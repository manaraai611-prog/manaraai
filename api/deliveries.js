/* منارة — مشغّل التسليم المجدول (Backend Cron، بلا متصفح).
   يُستدعى كل ساعة من Supabase pg_cron أو مجدول خارجي أو Vercel Cron:
   GET/POST /api/deliveries  مع ترويسة x-cron-secret أو Authorization Bearer.
   المهام: جرعات مستحقة، فيديوهات جديدة لقنوات متابَعة، ملخص أسبوعي.
   منع التكرار: مفتاح dedupe في delivery_history يُفحص قبل كل إرسال. */
"use strict";
var fs = require("fs");
var path = require("path");
var S = require("./_shared");

var _data = null;
function loadData() {
  if (_data) return _data;
  var candidates = [
    path.join(__dirname, "..", "data", "manara_v1.1.json"),
    path.join(process.cwd(), "data", "manara_v1.1.json")
  ];
  for (var i = 0; i < candidates.length; i++) {
    try { _data = JSON.parse(fs.readFileSync(candidates[i], "utf8")); return _data; }
    catch (e) { /* جرّب التالي */ }
  }
  throw new Error("data/manara_v1.1.json غير موجود في الحزمة");
}
function normAr(s) {
  return String(s || "").toLowerCase()
    .replace(/[ً-ٰٟ]/g, "").replace(/[إأآا]/g, "ا")
    .replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/\s+/g, " ").trim();
}
function tokensOf(s) {
  return normAr(s).split(/[^a-z0-9؀-ۿ]+/)
    .filter(function (t) { return t.length >= 3; });
}

/* اختيار قناة الجرعة: مطابقة موضوع الاهتمام + تدوير بعيدًا عن المرسل حديثًا. */
function pickDoseChannel(data, interestText, recentRows) {
  var tokens = tokensOf(interestText || "");
  var scored = data.channels.map(function (c) {
    var hay = normAr(c.name + " " + c.field + " " + c.specialty + " " + (c.sub || "") + " " + (c.desc || ""));
    var hits = tokens.filter(function (t) { return hay.indexOf(t) !== -1; }).length;
    return { c: c, hits: hits };
  }).filter(function (x) { return tokens.length ? x.hits > 0 : true; })
    .sort(function (a, b) {
      return (b.hits - a.hits) || ((b.c.score || 0) - (a.c.score || 0));
    });
  var fresh = scored.filter(function (x) { return recentRows.indexOf(x.c.m) === -1; });
  var pick = (fresh[0] || scored[0] || {}).c;
  return pick || null;
}
function doseMessage(channel, interestText) {
  return "🌟 جرعتك المعرفية من منارة"
    + (interestText ? " — " + interestText : "") + "\n\n"
    + channel.name + " (م" + channel.m + ")\n"
    + channel.field + " / " + channel.specialty + "\n"
    + "المتابعون: " + S.fmtNum(channel.followers)
    + " (رصد " + (channel.obsDate || "بلا تاريخ") + ")\n"
    + (channel.desc ? String(channel.desc).slice(0, 220) + "\n" : "")
    + (channel.yt ? channel.yt + "\n" : "")
    + "\nلإيقاف مؤقت: /pause — للإلغاء: /cancel";
}

async function alreadyDelivered(cfg, dedupeKey) {
  var rows = await S.sbSelect(cfg,
    "delivery_history?select=id&payload_summary->>dedupe_key=eq."
    + encodeURIComponent(dedupeKey) + "&status=eq.sent&limit=1");
  return rows.length > 0;
}
async function recordDelivery(cfg, row) {
  try { await S.sbInsert(cfg, "delivery_history", [row]); }
  catch (e) { console.error("delivery_history insert failed:", e.message); }
}
async function sendAndRecord(cfg, opts) {
  if (await alreadyDelivered(cfg, opts.dedupeKey)) return "duplicate";
  var sent = await S.tgSend(opts.chatId, opts.text);
  await recordDelivery(cfg, {
    user_id: opts.userId,
    subscription_id: opts.subscriptionId || null,
    channel_id: opts.channelId || null,
    delivery_channel: "telegram",
    status: sent.ok ? "sent" : "failed",
    scheduled_for: new Date().toISOString(),
    sent_at: sent.ok ? new Date().toISOString() : null,
    error_message: sent.ok ? null : sent.error,
    payload_summary: Object.assign({ dedupe_key: opts.dedupeKey, kind: opts.kind }, opts.payload || {})
  });
  if (!sent.ok && sent.blocked) {
    /* المستخدم حظر البوت — عطّل الربط حتى لا نكرر المحاولة */
    await S.sbUpdate(cfg, "telegram_connections?user_id=eq." + opts.userId,
      { is_active: false, updated_at: new Date().toISOString() });
  }
  return sent.ok ? "sent" : "failed";
}

async function runDoses(cfg, data, now, report) {
  var subs = await S.sbSelect(cfg,
    "subscriptions?select=*&delivery_channel=eq.telegram&is_active=eq.true&limit=500");
  for (var i = 0; i < subs.length; i++) {
    var sub = subs[i];
    var due = S.subscriptionDue(sub, now);
    if (!due.due) { report.skipped[due.reason] = (report.skipped[due.reason] || 0) + 1; continue; }
    var conn = await S.sbSelect(cfg,
      "telegram_connections?select=telegram_chat_id,is_active&user_id=eq." + sub.user_id + "&limit=1");
    if (!conn[0] || !conn[0].is_active) { report.skipped.no_connection++; continue; }
    var recent = await S.sbSelect(cfg,
      "delivery_history?select=payload_summary&user_id=eq." + sub.user_id
      + "&status=eq.sent&order=created_at.desc&limit=14");
    var recentRows = recent.map(function (r) {
      return r.payload_summary && r.payload_summary.channel_row;
    }).filter(Boolean);
    var channel = pickDoseChannel(data, sub.interest_text, recentRows);
    if (!channel) { report.skipped.no_channel++; continue; }
    var result = await sendAndRecord(cfg, {
      userId: sub.user_id, subscriptionId: sub.id,
      chatId: conn[0].telegram_chat_id,
      text: doseMessage(channel, sub.interest_text),
      dedupeKey: due.dedupeKey, kind: "dose",
      payload: { channel_row: channel.m, channel_name: channel.name }
    });
    report.doses[result] = (report.doses[result] || 0) + 1;
  }
}

/* فيديو جديد لقناة متابَعة — عبر قائمة الرفع (وحدتا حصّة لكل قناة). */
async function latestUpload(handle, channelId) {
  var key = process.env.YOUTUBE_API_KEY;
  if (!key) return null;
  var params = new URLSearchParams({
    part: "contentDetails", key: key
  });
  if (channelId) params.set("id", channelId);
  else if (handle) params.set("forHandle", handle);
  else return null;
  var f = await S.fetchWithTimeout(
    "https://www.googleapis.com/youtube/v3/channels?" + params.toString(),
    { method: "GET" }, 15000);
  var json = f.res.ok ? await f.res.json() : null;
  f.clear();
  var item = json && json.items && json.items[0];
  var uploads = item && item.contentDetails && item.contentDetails.relatedPlaylists
    && item.contentDetails.relatedPlaylists.uploads;
  if (!uploads) return null;
  var p2 = new URLSearchParams({
    part: "snippet", playlistId: uploads, maxResults: "1", key: key
  });
  var f2 = await S.fetchWithTimeout(
    "https://www.googleapis.com/youtube/v3/playlistItems?" + p2.toString(),
    { method: "GET" }, 15000);
  var j2 = f2.res.ok ? await f2.res.json() : null;
  f2.clear();
  var sn = j2 && j2.items && j2.items[0] && j2.items[0].snippet;
  if (!sn) return null;
  return {
    videoId: sn.resourceId && sn.resourceId.videoId,
    title: sn.title, publishedAt: sn.publishedAt
  };
}

async function runNewVideos(cfg, now, report) {
  if (!process.env.YOUTUBE_API_KEY) { report.newVideos.note = "YOUTUBE_API_KEY غير مضبوط"; return; }
  var saved = await S.sbSelect(cfg,
    "saved_channels?select=user_id,channel_id,channels(source_row_no,channel_name,youtube_handle,youtube_channel_id)&limit=100");
  var checked = 0;
  for (var i = 0; i < saved.length && checked < 20; i++) {
    var row = saved[i];
    var ch = row.channels;
    if (!ch) continue;
    var conn = await S.sbSelect(cfg,
      "telegram_connections?select=telegram_chat_id,is_active&user_id=eq." + row.user_id + "&limit=1");
    if (!conn[0] || !conn[0].is_active) continue;
    checked++;
    var latest = await latestUpload(ch.youtube_handle, ch.youtube_channel_id);
    if (!latest || !latest.videoId) continue;
    /* فقط الجديد فعلًا (آخر 48 ساعة) حتى لا نغرق المستخدم بفيديوهات قديمة */
    if (now - new Date(latest.publishedAt) > 48 * 3600000) continue;
    var result = await sendAndRecord(cfg, {
      userId: row.user_id, channelId: row.channel_id,
      chatId: conn[0].telegram_chat_id,
      text: "🎬 فيديو جديد من قناة تتابعها في منارة\n\n"
        + ch.channel_name + " (م" + ch.source_row_no + ")\n"
        + latest.title + "\n"
        + "https://youtube.com/watch?v=" + latest.videoId,
      dedupeKey: "video:" + row.user_id + ":" + latest.videoId,
      kind: "new_video",
      payload: { video_id: latest.videoId, channel_row: ch.source_row_no }
    });
    report.newVideos[result] = (report.newVideos[result] || 0) + 1;
  }
  report.newVideos.checked = checked;
}

async function runWeeklySummary(cfg, now, report) {
  var subs = await S.sbSelect(cfg,
    "subscriptions?select=user_id,timezone,quiet_start,quiet_end&delivery_channel=eq.telegram&is_active=eq.true&weekly_summary=eq.true&limit=200");
  var byUser = {};
  subs.forEach(function (s) { byUser[s.user_id] = s; });
  var userIds = Object.keys(byUser);
  for (var i = 0; i < userIds.length; i++) {
    var sub = byUser[userIds[i]];
    var parts = S.localParts(now, sub.timezone || "Africa/Cairo");
    if (parts.weekday !== 0 || parts.hour < 20) continue; /* الأحد مساءً */
    if (S.isQuietHour(parts.hour, S.hourOf(sub.quiet_start, null), S.hourOf(sub.quiet_end, null))) continue;
    var conn = await S.sbSelect(cfg,
      "telegram_connections?select=telegram_chat_id,is_active&user_id=eq." + userIds[i] + "&limit=1");
    if (!conn[0] || !conn[0].is_active) continue;
    var since = new Date(now - 7 * 86400000).toISOString();
    var history = await S.sbSelect(cfg,
      "delivery_history?select=payload_summary&user_id=eq." + userIds[i]
      + "&status=eq.sent&created_at=gte." + encodeURIComponent(since) + "&limit=100");
    var doses = history.filter(function (h) {
      return h.payload_summary && h.payload_summary.kind === "dose";
    }).length;
    var videos = history.filter(function (h) {
      return h.payload_summary && h.payload_summary.kind === "new_video";
    }).length;
    var weekKey = parts.dateStr.slice(0, 4) + "-W"
      + String(Math.ceil((new Date(parts.dateStr).getTime() / 86400000) / 7));
    var result = await sendAndRecord(cfg, {
      userId: userIds[i], chatId: conn[0].telegram_chat_id,
      text: "🗓️ ملخصك الأسبوعي من منارة\n"
        + "جرعات معرفية وصلتك: " + doses + "\n"
        + "إشعارات فيديوهات جديدة: " + videos + "\n"
        + "واصل الاستكشاف — واسأل الوكيل عن مسار تعلم أو فكرة قناة في أي وقت.",
      dedupeKey: "summary:" + userIds[i] + ":" + weekKey,
      kind: "weekly_summary", payload: { doses: doses, videos: videos }
    });
    report.weeklySummary[result] = (report.weeklySummary[result] || 0) + 1;
  }
}

module.exports = async function handler(req, res) {
  var cronSecret = process.env.CRON_SECRET;
  var given = req.headers["x-cron-secret"]
    || String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!cronSecret || given !== cronSecret) {
    S.jsonReply(res, 403, { ok: false, error: "cron secret mismatch" });
    return;
  }
  var cfg = S.supabaseConfig();
  if (!cfg) {
    S.jsonReply(res, 503, { ok: false, error: "Supabase غير مفعّل — لا تسليم قبل ضبط مفاتيحه واستيراد البيانات." });
    return;
  }
  var now = new Date();
  var report = {
    ok: true, ranAt: now.toISOString(),
    doses: {}, newVideos: {}, weeklySummary: {},
    skipped: { no_connection: 0, no_channel: 0 }
  };
  try {
    var data = loadData();
    await runDoses(cfg, data, now, report);
    await runNewVideos(cfg, now, report);
    await runWeeklySummary(cfg, now, report);
    S.jsonReply(res, 200, report);
  } catch (e) {
    S.jsonReply(res, 500, { ok: false, error: e.message, report: report });
  }
};
module.exports.config = { maxDuration: 60 };
module.exports.pickDoseChannel = pickDoseChannel;
module.exports.doseMessage = doseMessage;
