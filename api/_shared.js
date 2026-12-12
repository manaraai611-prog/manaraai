/* منارة — أدوات خادمية مشتركة لنقاط Telegram والاشتراكات والتسليم.
   كل الأسرار من متغيرات البيئة فقط. لا مفتاح في الكود. */
"use strict";
var crypto = require("crypto");

function supabaseConfig() {
  var url = process.env.SUPABASE_URL;
  var serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  var anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !serviceKey) return null;
  return { url: url.replace(/\/$/, ""), serviceKey: serviceKey, anonKey: anonKey || serviceKey };
}
function sbHeaders(cfg, extra) {
  return Object.assign({
    "apikey": cfg.serviceKey,
    "Authorization": "Bearer " + cfg.serviceKey,
    "Content-Type": "application/json"
  }, extra || {});
}
async function fetchWithTimeout(url, options, ms) {
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, ms || 15000);
  try {
    var res = await fetch(url, Object.assign({}, options || {}, { signal: controller.signal }));
    return { res: res, clear: function () { clearTimeout(timer); } };
  } catch (e) {
    clearTimeout(timer);
    throw e;
  }
}
async function sbSelect(cfg, path) {
  var f = await fetchWithTimeout(cfg.url + "/rest/v1/" + path,
    { method: "GET", headers: sbHeaders(cfg) }, 15000);
  var json = null;
  try { json = await f.res.json(); } catch (e) { /* غير JSON */ }
  var ok = f.res.ok, status = f.res.status;
  f.clear();
  if (!ok) throw new Error("Supabase HTTP " + status);
  return json || [];
}
async function sbInsert(cfg, table, rows) {
  var f = await fetchWithTimeout(cfg.url + "/rest/v1/" + table, {
    method: "POST",
    headers: sbHeaders(cfg, { "Prefer": "return=representation" }),
    body: JSON.stringify(rows)
  }, 15000);
  var json = null;
  try { json = await f.res.json(); } catch (e) { /* غير JSON */ }
  var ok = f.res.ok, status = f.res.status;
  f.clear();
  if (!ok) throw new Error("Supabase insert HTTP " + status + (json && json.message ? ": " + json.message : ""));
  return json || [];
}
async function sbUpdate(cfg, path, patch) {
  var f = await fetchWithTimeout(cfg.url + "/rest/v1/" + path, {
    method: "PATCH",
    headers: sbHeaders(cfg, { "Prefer": "return=representation" }),
    body: JSON.stringify(patch)
  }, 15000);
  var json = null;
  try { json = await f.res.json(); } catch (e) { /* غير JSON */ }
  var ok = f.res.ok, status = f.res.status;
  f.clear();
  if (!ok) throw new Error("Supabase update HTTP " + status + (json && json.message ? ": " + json.message : ""));
  return json || [];
}

/* هوية المستخدم من توكن Supabase Auth فقط — لا user_id من العميل. */
async function verifyUser(cfg, req) {
  var auth = (req.headers && (req.headers.authorization || req.headers.Authorization)) || "";
  var m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) return null;
  var f = await fetchWithTimeout(cfg.url + "/auth/v1/user", {
    method: "GET",
    headers: { "apikey": cfg.anonKey, "Authorization": "Bearer " + m[1] }
  }, 10000);
  if (!f.res.ok) { f.clear(); return null; }
  var user = await f.res.json();
  f.clear();
  return user && user.id ? user.id : null;
}

/* إرسال رسالة Telegram — ينجح فقط لو المستخدم بدأ البوت بنفسه (Start). */
async function tgSend(chatId, text) {
  var token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, error: "TELEGRAM_BOT_TOKEN غير مضبوط في متغيرات البيئة." };
  try {
    var f = await fetchWithTimeout(
      "https://api.telegram.org/bot" + token + "/sendMessage", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: text, disable_web_page_preview: false })
      }, 15000);
    var json = null;
    try { json = await f.res.json(); } catch (e) { /* غير JSON */ }
    var status = f.res.status;
    f.clear();
    if (json && json.ok) return { ok: true, messageId: json.result && json.result.message_id };
    return {
      ok: false, status: status,
      blocked: status === 403,
      error: (json && json.description) || ("Telegram HTTP " + status)
    };
  } catch (e) {
    return { ok: false, error: "تعذّر الوصول لـTelegram: " + (e && e.message ? e.message : "خطأ شبكة") };
  }
}

function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") {
      try { return Promise.resolve(JSON.parse(req.body)); } catch (e) { return Promise.resolve(null); }
    }
    return Promise.resolve(req.body);
  }
  return new Promise(function (resolve) {
    var chunks = [];
    req.on("data", function (c) { chunks.push(c); });
    req.on("end", function () {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch (e) { resolve(null); }
    });
    req.on("error", function () { resolve(null); });
  });
}
function jsonReply(res, status, obj) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.status(status).json(obj);
}
function actionOf(req) {
  var q = req.query || {};
  if (q.action) return String(q.action);
  try {
    var u = new URL(req.url, "http://localhost");
    return u.searchParams.get("action") || "";
  } catch (e) { return ""; }
}

/* أجزاء الوقت المحلي في منطقة زمنية (افتراضي Africa/Cairo). */
function localParts(date, timeZone) {
  var tz = timeZone || "Africa/Cairo";
  var fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, weekday: "short", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false
  });
  var parts = {};
  fmt.formatToParts(date).forEach(function (p) { parts[p.type] = p.value; });
  var days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  var hour = parseInt(parts.hour, 10) % 24;
  return {
    dateStr: parts.year + "-" + parts.month + "-" + parts.day,
    weekday: days[parts.weekday],
    hour: hour, minute: parseInt(parts.minute, 10)
  };
}
function hourOf(timeStr, fallback) {
  if (!timeStr) return fallback;
  var h = parseInt(String(timeStr).slice(0, 2), 10);
  return isNaN(h) ? fallback : h;
}
/* ساعات هدوء قد تعبر منتصف الليل (مثل 23 → 7). */
function isQuietHour(hour, quietStart, quietEnd) {
  if (quietStart === null || quietStart === undefined
    || quietEnd === null || quietEnd === undefined) return false;
  if (quietStart === quietEnd) return false;
  if (quietStart < quietEnd) return hour >= quietStart && hour < quietEnd;
  return hour >= quietStart || hour < quietEnd;
}
/* استحقاق جرعة الآن: يوم مطابق + بعد ساعة الجدولة + خارج الهدوء.
   منع التكرار بمفتاح dedupe يومي في طبقة التسليم. */
function subscriptionDue(sub, now) {
  if (!sub.is_active) return { due: false, reason: "inactive" };
  if (sub.paused_until && new Date(sub.paused_until) > now) {
    return { due: false, reason: "paused" };
  }
  var parts = localParts(now, sub.timezone || "Africa/Cairo");
  var schedHour = hourOf(sub.schedule_time, 9);
  if (parts.hour < schedHour) return { due: false, reason: "before_schedule", parts: parts };
  var quietStart = sub.quiet_start ? hourOf(sub.quiet_start, null) : null;
  var quietEnd = sub.quiet_end ? hourOf(sub.quiet_end, null) : null;
  if (isQuietHour(parts.hour, quietStart, quietEnd)) {
    return { due: false, reason: "quiet_hours", parts: parts };
  }
  var days = Array.isArray(sub.days_of_week) ? sub.days_of_week : null;
  if (days && days.length) {
    if (days.indexOf(parts.weekday) === -1) return { due: false, reason: "wrong_day", parts: parts };
  } else if (sub.frequency === "weekly") {
    if (parts.weekday !== 5) return { due: false, reason: "wrong_day", parts: parts }; /* الجمعة افتراضيًا */
  }
  return { due: true, parts: parts, dedupeKey: "dose:" + sub.id + ":" + parts.dateStr };
}

function sha256(text) {
  return crypto.createHash("sha256").update(String(text)).digest("hex");
}
function newLinkCode() {
  var alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; /* بلا أحرف ملتبسة */
  var bytes = crypto.randomBytes(8);
  var code = "";
  for (var i = 0; i < 8; i++) code += alphabet[bytes[i] % alphabet.length];
  return code;
}
function fmtNum(n) {
  if (n === null || n === undefined) return "—";
  return Number(n).toLocaleString("en-US");
}

module.exports = {
  supabaseConfig, sbHeaders, sbSelect, sbInsert, sbUpdate, verifyUser,
  tgSend, readBody, jsonReply, actionOf, localParts, hourOf, isQuietHour,
  subscriptionDue, sha256, newLinkCode, fmtNum, fetchWithTimeout
};
