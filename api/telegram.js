/* منارة — ربط Telegram بالحساب عبر رمز مؤقت وحيد الاستخدام.
   POST /api/telegram?action=link-code   (جلسة موثقة) → رمز + رابط البوت
   POST /api/telegram?action=webhook     (Telegram فقط، بسرّ Webhook)
   GET  /api/telegram?action=status      (جلسة موثقة)
   POST /api/telegram?action=test        (جلسة موثقة) → رسالة اختبار حقيقية
   POST /api/telegram?action=unlink      (جلسة موثقة)
   POST /api/telegram?action=set-webhook (سرّ الجدولة) → تسجيل Webhook
   ملحوظة Telegram: البوت لا يبدأ محادثة خاصة؛ المستخدم يضغط Start أولًا. */
"use strict";
var S = require("./_shared");

var CODE_TTL_MINUTES = 10;

async function requireUser(req, res) {
  var cfg = S.supabaseConfig();
  if (!cfg) {
    S.jsonReply(res, 503, { ok: false, error: "Supabase غير مفعّل بعد (مفاتيحه لم تُضبط في متغيرات البيئة)." });
    return null;
  }
  var userId = await S.verifyUser(cfg, req);
  if (!userId) {
    S.jsonReply(res, 401, { ok: false, error: "سجّل الدخول أولًا — ربط Telegram يحتاج جلسة مستخدم موثقة." });
    return null;
  }
  return { cfg: cfg, userId: userId };
}

/* سرّ الـWebhook: من البيئة إن وُجد، وإلا يُشتق حتميًا من توكن البوت
   (لا يحتاج ضبطًا يدويًا، ولا يعرفه إلا الخادم وTelegram). */
function webhookSecret() {
  if (process.env.TELEGRAM_WEBHOOK_SECRET) {
    /* Telegram يقبل في secret_token الحروف والأرقام و_ و- فقط (1–256)؛
       أي قيمة مضبوطة يدويًا بغير ذلك تُنظَّف بدل أن يفشل تسجيل Webhook. */
    var cleaned = String(process.env.TELEGRAM_WEBHOOK_SECRET).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 256);
    if (cleaned) return cleaned;
  }
  var token = process.env.TELEGRAM_BOT_TOKEN || "";
  return token ? S.sha256("manara-tg-webhook:" + token) : null;
}

/* رابط المنصة العام: نطاق الطلب الحالي أولًا (يعكس النشر الفعلي حتى لو
   تغيّر الرابط)، ثم PUBLIC_BASE_URL احتياطيًا. */
function baseUrl(req) {
  var host = (req && req.headers && (req.headers["x-forwarded-host"] || req.headers.host)) || "";
  if (host) return "https://" + String(host).split(",")[0].trim();
  if (process.env.PUBLIC_BASE_URL) return String(process.env.PUBLIC_BASE_URL).replace(/\/$/, "");
  return null;
}

async function registerWebhook(req) {
  var token = process.env.TELEGRAM_BOT_TOKEN;
  var secret = webhookSecret();
  var base = baseUrl(req);
  if (!token || !secret || !base) return { ok: false, error: "missing token/secret/base" };
  try {
    var f = await S.fetchWithTimeout("https://api.telegram.org/bot" + token + "/setWebhook", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: base + "/api/telegram?action=webhook",
        secret_token: secret,
        allowed_updates: ["message"]
      })
    }, 10000);
    var json = null;
    try { json = await f.res.json(); } catch (e) { /* غير JSON */ }
    f.clear();
    return { ok: !!(json && json.ok), description: json && json.description };
  } catch (e) {
    return { ok: false, error: e && e.message };
  }
}

async function handleLinkCode(req, res) {
  var auth = await requireUser(req, res);
  if (!auth) return;
  var username = (process.env.TELEGRAM_BOT_USERNAME || "").replace(/^@/, "");
  if (!process.env.TELEGRAM_BOT_TOKEN || !username) {
    S.jsonReply(res, 503, {
      ok: false,
      error: "Telegram غير مهيأ بعد: اضبط TELEGRAM_BOT_TOKEN وTELEGRAM_BOT_USERNAME في متغيرات بيئة Vercel ثم أعد النشر."
    });
    return;
  }
  /* تسجيل Webhook تلقائيًا على نطاق النشر الحالي، ونتيجة التسجيل تظهر
     للمستخدم بدل الفشل الصامت. */
  var wh = await registerWebhook(req);
  var code = S.newLinkCode();
  var expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60000).toISOString();
  try {
    /* إبطال أي رمز سابق غير مستخدم لهذا المستخدم */
    await S.sbUpdate(auth.cfg,
      "telegram_link_codes?user_id=eq." + auth.userId + "&used_at=is.null",
      { used_at: new Date().toISOString() });
    await S.sbInsert(auth.cfg, "telegram_link_codes", [{
      user_id: auth.userId, code_hash: S.sha256(code), expires_at: expiresAt
    }]);
  } catch (e) {
    S.jsonReply(res, 502, {
      ok: false,
      error: "تعذّر إنشاء رمز الربط: " + e.message
        + " — تأكد من تنفيذ ملف ترحيل Telegram في Supabase (جدول telegram_link_codes)."
    });
    return;
  }
  S.jsonReply(res, 200, {
    ok: true, code: code, expiresAt: expiresAt, ttlMinutes: CODE_TTL_MINUTES,
    webhookOk: wh.ok,
    botUrl: "https://t.me/" + username + "?start=" + code,
    instructions: "افتح البوت واضغط Start — سيصل أمر الربط تلقائيًا. الرمز صالح "
      + CODE_TTL_MINUTES + " دقائق ولمرة واحدة فقط."
      + (wh.ok ? "" : " ⚠️ تنبيه: تسجيل Webhook البوت فشل (" + (wh.description || wh.error || "سبب غير معروف") + ") — البوت قد لا يرد.")
  });
}

async function linkChat(cfg, code, chatId, telegramUsername) {
  var rows = await S.sbSelect(cfg,
    "telegram_link_codes?select=id,user_id,expires_at,used_at&code_hash=eq." + S.sha256(code) + "&limit=1");
  var row = rows[0];
  if (!row) return { ok: false, error: "رمز الربط غير صحيح. أنشئ رمزًا جديدًا من المنصة." };
  if (row.used_at) return { ok: false, error: "رمز الربط استُخدم من قبل — أنشئ رمزًا جديدًا من المنصة." };
  if (new Date(row.expires_at) < new Date()) {
    return { ok: false, error: "انتهت صلاحية رمز الربط — أنشئ رمزًا جديدًا من المنصة." };
  }
  var now = new Date().toISOString();
  /* حساب Telegram واحد لحساب منارة واحد والعكس (قيود unique في المخطط) */
  var existing = await S.sbSelect(cfg,
    "telegram_connections?select=id,user_id&telegram_chat_id=eq." + encodeURIComponent(chatId) + "&limit=1");
  if (existing[0] && existing[0].user_id !== row.user_id) {
    return { ok: false, error: "حساب Telegram هذا مربوط بحساب منارة آخر." };
  }
  var mine = await S.sbSelect(cfg,
    "telegram_connections?select=id&user_id=eq." + row.user_id + "&limit=1");
  var payload = {
    telegram_chat_id: String(chatId),
    telegram_username: telegramUsername || null,
    is_verified: true, is_active: true,
    connected_at: now, disconnected_at: null, updated_at: now
  };
  if (mine[0]) {
    await S.sbUpdate(cfg, "telegram_connections?id=eq." + mine[0].id, payload);
  } else {
    await S.sbInsert(cfg, "telegram_connections",
      [Object.assign({ user_id: row.user_id }, payload)]);
  }
  await S.sbUpdate(cfg, "telegram_link_codes?id=eq." + row.id, { used_at: now });
  return { ok: true, userId: row.user_id };
}

async function userByChat(cfg, chatId) {
  var rows = await S.sbSelect(cfg,
    "telegram_connections?select=user_id,is_active&telegram_chat_id=eq."
    + encodeURIComponent(chatId) + "&limit=1");
  return rows[0] || null;
}

async function handleWebhook(req, res) {
  var secret = webhookSecret();
  var given = req.headers["x-telegram-bot-api-secret-token"];
  if (!secret || given !== secret) {
    S.jsonReply(res, 403, { ok: false, error: "webhook secret mismatch" });
    return;
  }
  var cfg = S.supabaseConfig();
  if (!cfg) { S.jsonReply(res, 503, { ok: false, error: "supabase not configured" }); return; }
  var body = await S.readBody(req);
  var msg = body && body.message;
  if (!msg || !msg.chat || !msg.text) { S.jsonReply(res, 200, { ok: true }); return; }
  var chatId = String(msg.chat.id);
  var text = String(msg.text).trim();
  var username = msg.from && msg.from.username;
  try {
    var startMatch = /^\/(?:start|link)\s+([A-Za-z0-9]{6,16})$/.exec(text);
    if (startMatch) {
      var linked = await linkChat(cfg, startMatch[1].toUpperCase(), chatId, username);
      await S.tgSend(chatId, linked.ok
        ? "✅ تم ربط حسابك في منارة بنجاح.\nستصلك الجرعات المعرفية وإشعارات القنوات المتابَعة هنا حسب اشتراكك.\nالأوامر: /status الحالة، /pause إيقاف مؤقت، /resume استئناف، /cancel إلغاء الاشتراكات."
        : "⚠️ " + linked.error);
    } else if (/^\/start$/.test(text)) {
      await S.tgSend(chatId,
        "أهلًا بك في بوت منارة 🌟\nللربط: افتح المنصة واضغط «اربط Telegram» ثم افتح الرابط الذي سيظهر لك واضغط Start هنا.");
    } else if (/^\/(pause|resume|cancel|status|help)$/.test(text)) {
      var conn = await userByChat(cfg, chatId);
      if (!conn) {
        await S.tgSend(chatId, "حسابك غير مربوط بعد. اربطه من المنصة بزر «اربط Telegram».");
      } else if (text === "/status") {
        var subs = await S.sbSelect(cfg,
          "subscriptions?select=frequency,schedule_time,timezone,is_active,paused_until&user_id=eq."
          + conn.user_id + "&delivery_channel=eq.telegram");
        var lines = subs.map(function (s) {
          return "• " + (s.frequency === "weekly" ? "أسبوعي" : "يومي")
            + " الساعة " + String(s.schedule_time || "09:00").slice(0, 5)
            + " (" + (s.timezone || "Africa/Cairo") + ") — "
            + (s.is_active ? "نشط" : "متوقف");
        });
        await S.tgSend(chatId, subs.length
          ? "اشتراكاتك في منارة:\n" + lines.join("\n")
          : "لا اشتراكات Telegram بعد — أنشئ اشتراكًا من المنصة.");
      } else if (text === "/help") {
        await S.tgSend(chatId, "الأوامر: /status الحالة، /pause إيقاف مؤقت، /resume استئناف، /cancel إلغاء كل الاشتراكات.");
      } else {
        var patch = text === "/pause"
          ? { paused_until: new Date(Date.now() + 7 * 86400000).toISOString(), updated_at: new Date().toISOString() }
          : text === "/resume"
            ? { paused_until: null, is_active: true, updated_at: new Date().toISOString() }
            : { is_active: false, updated_at: new Date().toISOString() };
        await S.sbUpdate(cfg,
          "subscriptions?user_id=eq." + conn.user_id + "&delivery_channel=eq.telegram", patch);
        await S.tgSend(chatId,
          text === "/pause" ? "⏸️ تم إيقاف إشعارات منارة مؤقتًا لمدة 7 أيام. /resume للاستئناف."
            : text === "/resume" ? "▶️ تم استئناف إشعارات منارة."
              : "🛑 تم إلغاء كل اشتراكات Telegram في منارة. يمكنك إنشاء اشتراك جديد من المنصة في أي وقت.");
      }
    }
  } catch (e) {
    /* Telegram يعيد المحاولة عند غير 200 — نسجل ونقرّ بالاستلام */
    console.error("telegram webhook error:", e && e.message);
  }
  S.jsonReply(res, 200, { ok: true });
}

async function handleStatus(req, res) {
  var auth = await requireUser(req, res);
  if (!auth) return;
  var rows = await S.sbSelect(auth.cfg,
    "telegram_connections?select=telegram_username,is_verified,is_active,connected_at&user_id=eq."
    + auth.userId + "&limit=1");
  S.jsonReply(res, 200, {
    ok: true,
    configured: !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_BOT_USERNAME),
    connection: rows[0] || null
  });
}

async function handleTest(req, res) {
  var auth = await requireUser(req, res);
  if (!auth) return;
  var rows = await S.sbSelect(auth.cfg,
    "telegram_connections?select=telegram_chat_id,is_active&user_id=eq." + auth.userId + "&limit=1");
  if (!rows[0] || !rows[0].is_active) {
    S.jsonReply(res, 400, {
      ok: false,
      error: "لا حساب Telegram مربوط ونشط — اربط حسابك أولًا واضغط Start في البوت."
    });
    return;
  }
  var sent = await S.tgSend(rows[0].telegram_chat_id,
    "🧪 رسالة اختبار من منارة — الربط يعمل. ستصلك الجرعات والإشعارات هنا حسب اشتراكك.");
  S.jsonReply(res, sent.ok ? 200 : 502, {
    ok: sent.ok,
    error: sent.ok ? null : ("فشل الإرسال: " + sent.error),
    messageId: sent.messageId || null
  });
}

async function handleUnlink(req, res) {
  var auth = await requireUser(req, res);
  if (!auth) return;
  var rows = await S.sbSelect(auth.cfg,
    "telegram_connections?select=telegram_chat_id&user_id=eq." + auth.userId + "&limit=1");
  await S.sbUpdate(auth.cfg, "telegram_connections?user_id=eq." + auth.userId, {
    is_active: false, disconnected_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  });
  if (rows[0]) {
    await S.tgSend(rows[0].telegram_chat_id,
      "تم فك ربط حساب Telegram من منارة. لن تصلك إشعارات بعد الآن.");
  }
  S.jsonReply(res, 200, { ok: true });
}

async function handleSetWebhook(req, res) {
  var cronSecret = process.env.CRON_SECRET;
  var given = req.headers["x-cron-secret"]
    || String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!cronSecret || given !== cronSecret) {
    S.jsonReply(res, 403, { ok: false, error: "cron secret mismatch" });
    return;
  }
  var token = process.env.TELEGRAM_BOT_TOKEN;
  var secret = webhookSecret();
  var body = await S.readBody(req);
  var base = (body && body.baseUrl) || baseUrl(req);
  if (!token || !secret || !base) {
    S.jsonReply(res, 503, {
      ok: false,
      error: "يلزم TELEGRAM_BOT_TOKEN ورابط المنصة العام (baseUrl)."
    });
    return;
  }
  var f = await S.fetchWithTimeout("https://api.telegram.org/bot" + token + "/setWebhook", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: String(base).replace(/\/$/, "") + "/api/telegram?action=webhook",
      secret_token: secret,
      allowed_updates: ["message"]
    })
  }, 15000);
  var json = null;
  try { json = await f.res.json(); } catch (e) { /* غير JSON */ }
  f.clear();
  S.jsonReply(res, json && json.ok ? 200 : 502, {
    ok: !!(json && json.ok),
    description: json && json.description
  });
}

module.exports = async function handler(req, res) {
  var action = S.actionOf(req);
  try {
    if (action === "link-code" && req.method === "POST") return await handleLinkCode(req, res);
    if (action === "webhook" && req.method === "POST") return await handleWebhook(req, res);
    if (action === "status" && req.method === "GET") return await handleStatus(req, res);
    if (action === "test" && req.method === "POST") return await handleTest(req, res);
    if (action === "unlink" && req.method === "POST") return await handleUnlink(req, res);
    if (action === "set-webhook" && req.method === "POST") return await handleSetWebhook(req, res);
    S.jsonReply(res, 400, { ok: false, error: "إجراء غير معروف: " + action });
  } catch (e) {
    S.jsonReply(res, 500, { ok: false, error: "خطأ خادمي: " + (e && e.message ? e.message : "غير معروف") });
  }
};
module.exports.config = { maxDuration: 30 };
