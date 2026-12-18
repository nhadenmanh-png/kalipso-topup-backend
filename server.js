import express from "express";
import cors from "cors";
import crypto from "crypto";
import "dotenv/config";

const app = express();
const PORT = process.env.PORT || 3000;

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "https://nhadenmanh-png.github.io")
  .split(",")
  .map((s) => s.trim());

app.use(
  cors({
    origin(origin, cb) {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      return cb(new Error("CORS blocked"));
    }
  })
);

app.use(
  express.json({
    verify(req, _res, buf) {
      req.rawBody = buf;
    }
  })
);

const orders = new Map();

const PACKAGES = {
  pkg_78_8: { name: "78 + 8 Diamonds", amount: "$1.39", amountNum: 1.39 },
  pkg_156_6: { name: "156 + 6 Diamonds", amount: "$2.75", amountNum: 2.75 },
  pkg_257: { name: "257 Diamonds", amount: "$3.55", amountNum: 3.55 },
  pkg_weekly: { name: "Weekly Pass", amount: "$1.55", amountNum: 1.55 }
};

async function notifyTelegram(text) {
  const token = process.env.TG_BOT_TOKEN;
  const chatId = process.env.TG_CHAT_ID;
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" })
    });
  } catch (err) {
    console.error("Telegram notify error:", err.message);
  }
}

async function triggerAutoTopUp(order) {
  const apiUrl = process.env.TOPUP_PROVIDER_URL;
  const apiKey = process.env.TOPUP_PROVIDER_KEY;
  if (!apiUrl || !apiKey) return { completed: false, note: "Provider API not configured" };

  const res = await fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      orderId: order.orderId,
      game: order.game,
      userId: order.userId,
      serverId: order.serverId,
      packageId: order.packageId,
      packageName: order.packageName
    })
  });
  if (!res.ok) throw new Error(`Provider failed (${res.status}): ${await res.text()}`);
  const data = await res.json().catch(() => ({}));
  return { completed: true, providerRef: data.trxId || data.id || "OK" };
}

function verifyWebhookSignature(req) {
  const secret = process.env.WEBHOOK_SECRET;
  const provided = req.header("x-webhook-signature") || "";
  if (!secret || !provided || !req.rawBody) return false;
  const expected = crypto.createHmac("sha256", secret).update(req.rawBody).digest("hex");
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "kalipso-topup-backend", uptimeSec: Math.floor(process.uptime()) });
});

app.post("/api/game/check-id", async (req, res) => {
  const { game, userId, serverId } = req.body || {};
  if (!game || !userId) return res.status(400).json({ ok: false, message: "Missing game or userId" });
  if (game === "Mobile Legends" && !serverId) {
    return res.status(400).json({ ok: false, message: "Mobile Legends requires serverId" });
  }
  const checkUrl = process.env.GAME_CHECK_API_URL;
  const checkKey = process.env.GAME_CHECK_API_KEY;
  if (!checkUrl || !checkKey) {
    return res.status(501).json({ ok: false, message: "Game ID check API not configured" });
  }
  try {
    const r = await fetch(checkUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${checkKey}` },
      body: JSON.stringify({ game, userId, serverId })
    });
    const raw = await r.json().catch(() => ({}));
    const nickname = raw?.nickname || raw?.data?.nickname || raw?.username || "";
    if (!r.ok || !nickname) return res.status(404).json({ ok: false, message: "Player not found" });
    return res.json({ ok: true, nickname });
  } catch (err) {
    console.error("check-id error:", err.message);
    return res.status(500).json({ ok: false, message: "Check ID failed" });
  }
});

app.post("/api/topup/create", async (req, res) => {
  const { orderId, game, userId, serverId = "", playerName = "", packageId } = req.body || {};
  const pkg = PACKAGES[packageId];
  if (!orderId || !game || !userId || !pkg) {
    return res.status(400).json({ ok: false, message: "Invalid order payload" });
  }
  const existing = orders.get(orderId);
  if (existing) return res.json({ ok: true, orderId, status: existing.status });

  const order = {
    orderId,
    game,
    userId: String(userId).trim(),
    serverId: String(serverId).trim(),
    playerName: String(playerName).trim(),
    packageId,
    packageName: pkg.name,
    amount: pkg.amount,
    amountNum: pkg.amountNum,
    status: "PENDING",
    createdAt: new Date().toISOString(),
    paidAt: null,
    completedAt: null,
    providerRef: null
  };
  orders.set(orderId, order);

  await notifyTelegram(
    `🆕 <b>Order ថ្មី (PENDING)</b>\nOrder ID: <code>${order.orderId}</code>\nហ្គេម: ${order.game}\nID: <code>${order.userId}</code>${order.serverId ? ` (<code>${order.serverId}</code>)` : ""}\n${order.playerName ? `ឈ្មោះ: ${order.playerName}\n` : ""}កញ្ចប់: ${order.packageName} (${order.amount})`
  );
  return res.json({ ok: true, orderId, status: order.status });
});

app.get("/api/topup/status", (req, res) => {
  const orderId = String(req.query.orderId || "").trim();
  if (!orderId) return res.status(400).json({ ok: false, message: "orderId is required" });
  const order = orders.get(orderId);
  if (!order) return res.status(404).json({ ok: false, status: "NOT_FOUND", message: "Order not found" });
  return res.json({
    ok: true,
    orderId: order.orderId,
    status: order.status,
    packageName: order.packageName,
    amount: order.amount,
    paidAt: order.paidAt,
    completedAt: order.completedAt
  });
});

app.post("/api/webhook/payment", async (req, res) => {
  if (!verifyWebhookSignature(req)) return res.status(401).json({ ok: false, message: "Invalid webhook signature" });
  const { orderId, status, paidAmount } = req.body || {};
  if (!orderId) return res.status(400).json({ ok: false, message: "orderId is required" });
  const order = orders.get(orderId);
  if (!order) return res.status(404).json({ ok: false, message: "Order not found" });
  if (status && status !== "PAID") return res.json({ ok: true, ignored: true, status: order.status });
  if (typeof paidAmount === "number" && paidAmount < order.amountNum) {
    return res.status(400).json({ ok: false, message: "Paid amount is less than package price" });
  }
  if (order.status === "COMPLETED") return res.json({ ok: true, orderId, status: order.status });

  order.status = "PAID";
  order.paidAt = new Date().toISOString();
  await notifyTelegram(
    `💰 <b>លុយចូលធនាគារ (PAID)</b>\nOrder ID: <code>${order.orderId}</code>\nកញ្ចប់: ${order.packageName} (${order.amount})\nកំពុងបញ្ចូលពេជ្រស្វ័យប្រវត្តិ...`
  );

  try {
    const topupResult = await triggerAutoTopUp(order);
    if (topupResult.completed) {
      order.status = "COMPLETED";
      order.completedAt = new Date().toISOString();
      order.providerRef = topupResult.providerRef;
      await notifyTelegram(`✅ <b>បញ្ចូលពេជ្រជោគជ័យ (COMPLETED)</b>\nOrder ID: <code>${order.orderId}</code>\nRef: <code>${order.providerRef}</code>`);
    }
  } catch (err) {
    console.error("Auto top-up error:", err.message);
    await notifyTelegram(`⚠️ <b>PAID តែ Auto Top-Up បរាជ័យ</b>\nOrder ID: <code>${order.orderId}</code>\nមូលហេតុ: ${err.message}`);
  }
  return res.json({ ok: true, orderId: order.orderId, status: order.status });
});

app.listen(PORT, () => console.log(`Kalipso TopUp backend listening on port ${PORT}`));
