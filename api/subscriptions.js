/* منارة — اشتراكات الجرعات عبر Telegram.
   GET    /api/subscriptions                 قائمة اشتراكات المستخدم
   POST   /api/subscriptions                 إنشاء (يومي/أسبوعي/أيام محددة)
   POST   /api/subscriptions?action=pause    إيقاف مؤقت {id, days?}
   POST   /api/subscriptions?action=resume   استئناف {id}
   POST   /api/subscriptions?action=cancel   إلغاء {id}
   كل إجراء يؤكَّد برسالة Telegram إن كان الحساب مربوطًا. */
"use strict";
var S = require("./_shared");

async function requireUser(req, res) {
  var cfg = S.supabaseConfig();
  if (!cfg) {
    S.jsonReply(res, 503, { ok: false, error: "Supabase غير مفعّل بعد (مفاتيحه لم تُضبط في متغيرات البيئة)." });
    return null;
  }
  var userId = await S.verifyUser(cfg, req);
  if (!userId) {
    S.jsonReply(res, 401, { ok: false, error: "سجّل الدخول أولًا — الاشتراكات تحتاج جلسة مستخدم موثقة." });
    return null;
  }
  return { cfg: cfg, userId: userId };
}

async function confirmTelegram(cfg, userId, text) {
  try {
    var rows = await S.sbSelect(cfg,
      "telegram_connections?select=telegram_chat_id,is_active&user_id=eq." + userId + "&limit=1");
    if (rows[0] && rows[0].is_active) return await S.tgSend(rows[0].telegram_chat_id, text);
    return { ok: false, error: "Telegram غير مربوط" };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function describeSub(sub) {
  var daysNames = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  var when = sub.days_of_week && sub.days_of_week.length
    ? "أيام " + sub.days_of_week.map(function (d) { return daysNames[d]; }).join("، ")
    : sub.frequency === "weekly" ? "أسبوعيًا (الجمعة)" : "يوميًا";
  return when + " الساعة " + String(sub.schedule_time || "09:00").slice(0, 5)
    + " بتوقيت " + (sub.timezone || "Africa/Cairo")
    + (sub.interest_text ? " — موضوع: " + sub.interest_text : "")
    + (sub.quiet_start ? " — هدوء " + String(sub.quiet_start).slice(0, 5)
        + " إلى " + String(sub.quiet_end || "").slice(0, 5) : "");
}

async function handleCreate(req, res, auth) {
  var body = await S.readBody(req);
  if (!body) { S.jsonReply(res, 400, { ok: false, error: "جسم الطلب مش JSON سليم." }); return; }
  var frequency = body.frequency === "weekly" ? "weekly" : "daily";
  var days = Array.isArray(body.daysOfWeek)
    ? body.daysOfWeek.filter(function (d) { return Number.isInteger(d) && d >= 0 && d <= 6; })
    : null;
  if (days && !days.length) days = null;
  var hour = Number.isInteger(body.hour) && body.hour >= 0 && body.hour <= 23 ? body.hour : 9;
  var quietStart = Number.isInteger(body.quietStartHour) ? body.quietStartHour : null;
  var quietEnd = Number.isInteger(body.quietEndHour) ? body.quietEndHour : null;
  var interest = body.interestText ? String(body.interestText).slice(0, 200) : null;
  if (!interest && !body.categoryId && !body.channelId) {
    S.jsonReply(res, 400, { ok: false, error: "حدد موضوع الاهتمام أو مجالًا أو قناة للاشتراك." });
    return;
  }
  var row = {
    user_id: auth.userId,
    category_id: body.categoryId || null,
    channel_id: body.channelId || null,
    interest_text: interest,
    frequency: frequency,
    delivery_channel: "telegram",
    schedule_time: String(hour).padStart(2, "0") + ":00:00",
    timezone: body.timezone || "Africa/Cairo",
    is_active: true,
    days_of_week: days,
    quiet_start: quietStart !== null ? String(quietStart).padStart(2, "0") + ":00:00" : null,
    quiet_end: quietEnd !== null ? String(quietEnd).padStart(2, "0") + ":00:00" : null,
    weekly_summary: body.weeklySummary === true
  };
  var created;
  try {
    created = await S.sbInsert(auth.cfg, "subscriptions", [row]);
  } catch (e) {
    S.jsonReply(res, 502, {
      ok: false,
      error: "تعذّر إنشاء الاشتراك: " + e.message
        + " — تأكد من تنفيذ ملف ترحيل Telegram في Supabase (أعمدة الجدولة)."
    });
    return;
  }
  var sub = created[0] || row;
  var confirm = await confirmTelegram(auth.cfg, auth.userId,
    "✅ تم إنشاء اشتراكك في منارة.\n" + describeSub(sub)
    + "\nللإيقاف المؤقت أرسل /pause، وللإلغاء /cancel.");
  S.jsonReply(res, 200, {
    ok: true, subscription: sub,
    telegramConfirmation: confirm.ok,
    note: confirm.ok ? null
      : "الاشتراك أُنشئ، لكن تأكيد Telegram لم يصل (" + confirm.error + ") — اربط حسابك واضغط Start في البوت."
  });
}

async function handleAction(req, res, auth, action) {
  var body = await S.readBody(req);
  var id = body && body.id;
  if (!id) { S.jsonReply(res, 400, { ok: false, error: "مطلوب معرّف الاشتراك." }); return; }
  var now = new Date().toISOString();
  var patch = action === "pause"
    ? { paused_until: new Date(Date.now() + (Number(body.days) || 7) * 86400000).toISOString(), updated_at: now }
    : action === "resume"
      ? { paused_until: null, is_active: true, updated_at: now }
      : { is_active: false, updated_at: now };
  var updated = await S.sbUpdate(auth.cfg,
    "subscriptions?id=eq." + encodeURIComponent(id) + "&user_id=eq." + auth.userId, patch);
  if (!updated.length) {
    S.jsonReply(res, 404, { ok: false, error: "الاشتراك غير موجود أو ليس لك." });
    return;
  }
  var confirm = await confirmTelegram(auth.cfg, auth.userId,
    action === "pause" ? "⏸️ تم إيقاف اشتراك منارة مؤقتًا. /resume للاستئناف."
      : action === "resume" ? "▶️ تم استئناف اشتراك منارة."
        : "🛑 تم إلغاء اشتراك منارة. يمكنك إنشاء اشتراك جديد من المنصة في أي وقت.");
  S.jsonReply(res, 200, { ok: true, subscription: updated[0], telegramConfirmation: confirm.ok });
}

module.exports = async function handler(req, res) {
  try {
    var auth = await requireUser(req, res);
    if (!auth) return;
    var action = S.actionOf(req);
    if (req.method === "GET") {
      var subs = await S.sbSelect(auth.cfg,
        "subscriptions?select=*&user_id=eq." + auth.userId + "&order=created_at.desc");
      S.jsonReply(res, 200, { ok: true, subscriptions: subs });
      return;
    }
    if (req.method === "POST" && !action) return await handleCreate(req, res, auth);
    if (req.method === "POST" && ["pause", "resume", "cancel"].indexOf(action) !== -1) {
      return await handleAction(req, res, auth, action);
    }
    S.jsonReply(res, 400, { ok: false, error: "إجراء غير معروف: " + action });
  } catch (e) {
    S.jsonReply(res, 500, { ok: false, error: "خطأ خادمي: " + (e && e.message ? e.message : "غير معروف") });
  }
};
module.exports.config = { maxDuration: 30 };
module.exports.describeSub = describeSub;
