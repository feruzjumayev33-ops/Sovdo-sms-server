// Kichik SMS-yuborish serveri (Eskiz.uz orqali)
// -------------------------------------------------
// Bu server savdo-dafari.jsx ilovasi uchun "orqa tomon" (backend) vazifasini
// bajaradi: Eskiz.uz login/parolini shu yerda, muhit o'zgaruvchilarida
// (environment variables) yashirin saqlaydi va brauzerdan kelgan so'rov
// bo'yicha SMS yuboradi. Login/parol frontend kodida hech qachon ko'rinmaydi.

const express = require("express");
const cors = require("cors");

const app = express();
app.use(express.json());

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";
app.use(cors({ origin: ALLOWED_ORIGIN }));

const ESKIZ_BASE = "https://notify.eskiz.uz/api";
const ESKIZ_EMAIL = process.env.ESKIZ_EMAIL;
const ESKIZ_PASSWORD = process.env.ESKIZ_PASSWORD;
const ESKIZ_FROM = process.env.ESKIZ_FROM || "4546"; // standart test nomer

// Bulk so'rovda bir martada yuboriladigan maksimal SMS soni (xarajatni nazorat qilish uchun)
const MAX_BULK = 10;

let cachedToken = null;

async function getToken(forceRefresh = false) {
  if (cachedToken && !forceRefresh) return cachedToken;
  if (!ESKIZ_EMAIL || !ESKIZ_PASSWORD) {
    throw new Error("ESKIZ_EMAIL yoki ESKIZ_PASSWORD sozlanmagan (.env faylini tekshiring)");
  }
  const res = await fetch(`${ESKIZ_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ESKIZ_EMAIL, password: ESKIZ_PASSWORD }),
  });
  const json = await res.json();
  if (!res.ok || !json?.data?.token) {
    throw new Error("Eskiz.uz ga kirishda xatolik: " + JSON.stringify(json));
  }
  cachedToken = json.data.token;
  return cachedToken;
}

async function sendOneSms(phone, message, retry = true) {
  const token = await getToken();
  const res = await fetch(`${ESKIZ_BASE}/message/sms/send`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      mobile_phone: phone.replace(/[^\d]/g, ""),
      message,
      from: ESKIZ_FROM,
    }),
  });
  if (res.status === 401 && retry) {
    // token eskirgan bo'lishi mumkin — yangilab qayta urinamiz
    cachedToken = null;
    await getToken(true);
    return sendOneSms(phone, message, false);
  }
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json?.message || "SMS yuborishda xatolik");
  }
  return json;
}

app.get("/api/health", (req, res) => {
  res.json({ ok: true, configured: Boolean(ESKIZ_EMAIL && ESKIZ_PASSWORD) });
});

// Bitta mijozga SMS yuborish
app.post("/api/send-sms", async (req, res) => {
  const { phone, message } = req.body || {};
  if (!phone || !message) {
    return res.status(400).json({ ok: false, error: "phone va message majburiy" });
  }
  try {
    const result = await sendOneSms(phone, message);
    res.json({ ok: true, result });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Bir nechta mijozga birdaniga (10 tagacha) SMS yuborish
app.post("/api/send-bulk", async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0) {
    return res.status(400).json({ ok: false, error: "items bo'sh bo'lmasligi kerak" });
  }
  const limited = items.slice(0, MAX_BULK);
  const results = [];
  for (const item of limited) {
    try {
      await sendOneSms(item.phone, item.message);
      results.push({ phone: item.phone, ok: true });
    } catch (e) {
      results.push({ phone: item.phone, ok: false, error: e.message });
    }
  }
  res.json({
    ok: true,
    sent: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    skipped: items.length - limited.length,
    results,
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`SMS server ${PORT}-portda ishga tushdi`);
});
