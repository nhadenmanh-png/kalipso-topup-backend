const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

async function sendTelegramAlert(text) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: text
      })
    });
  } catch (err) {
    console.error("Telegram error:", err.message);
  }
}

// 1. ពិនិត្យស្ថានភាព Server
app.get("/", (req, res) => {
  res.json({ ok: true, service: "kalipso-topup-backend", status: "running" });
});

// 2. តេស្តផ្ញើសារចូល Telegram Bot របស់បង
app.get("/api/test-telegram", async (req, res) => {
  await sendTelegramAlert("✅ Kalipso TopUp Backend ភ្ជាប់ជាមួយ Telegram Bot បានជោគជ័យហើយ!");
  res.json({ ok: true, message: "Sent test message to Telegram" });
});

// 3. ទទួល Order ឬសំណើ Top-Up ពី Website
app.post("/api/topup/send", async (req, res) => {
  const { orderId, game, userId, serverId, packageName, amount } = req.body || {};

  const msg =
    `🛒 មានការបញ្ជាទិញថ្មី (Kalipso TopUp)\n` +
    `• Order ID: ${orderId || "N/A"}\n` +
    `• Game: ${game || "N/A"}\n` +
    `• Player ID: ${userId || "N/A"} (${serverId || "-"})\n` +
    `• Package: ${packageName || "N/A"}\n` +
    `• Amount: ${amount || "N/A"}`;

  await sendTelegramAlert(msg);

  // កំណត់ចំណាំ៖ នៅពេលមាន Game Top-Up Supplier API ពិតប្រាកដ សូមដាក់កូដហៅ API នៅត្រង់នេះ
  res.json({
    ok: true,
    received: true,
    message: "Order received and notified via Telegram"
  });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
