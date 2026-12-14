/* منارة — Agent Orchestrator (دالة Vercel serverless — Backend فقط).
   الوكيل لا يجيب من ذاكرة النموذج: يمر بخطوات صريحة —
   1) Intent Detection  2) Query Planning  3) Tool Selection
   4) Retrieval (Supabase عند توفره، وإلا الحصر المجمّد)  5) Live Search
   (YouTube Data API عند الحاجة فقط)  6) Evidence Validation
   7) Response Generation  8) Source Attribution  9) Conversation Memory.
   لا تُعرض إجابة قبل أن تعيد الأدوات بيانات فعلية أو تصرح بفراغها؛
   الرد يُولّد كاملًا خادميًا، يُتحقق من مطابقته للأدلة، ثم يُبث للعميل.
   النموذج الأساسي Gemini (GEMINI_API_KEY في متغيرات البيئة فقط)،
   وGroq بديل اختياري. مفاتيح YouTube/Supabase خادمية فقط.
   الاستخدام: POST /api/chat {message, model, mode, history, stream,
     conversationId} + Authorization: Bearer <supabase token> (اختياري). */

var fs = require("fs");
var path = require("path");

var DATA_PATH = path.join(__dirname, "..", "data", "manara_v1.1.json");
var dataCache = null;
var FROZEN_SOURCE = "الحصر المجمّد — إعادة إصدار 2026-12-07 (958 قناة أساسية)";
var SUPABASE_SOURCE = "قاعدة بيانات Supabase (مستوردة من الحصر المجمّد)";

function loadData() {
  if (dataCache) return dataCache;
  dataCache = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  return dataCache;
}

/* ---------- أدوات نص عربي ---------- */
function normAr(s) {
  return String(s || "")
    .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[ً-ٰٟـ]/g, "")
    .toLowerCase();
}
var STOP = {
  "من": 1, "في": 1, "الي": 1, "عن": 1, "علي": 1, "ما": 1, "هل": 1, "لو": 1,
  "ان": 1, "كان": 1, "اريد": 1, "عايز": 1, "عايزه": 1, "عاوز": 1, "عاوزه": 1,
  "قناه": 1, "قنوات": 1, "رشح": 1, "رشحلي": 1, "اقترح": 1, "اقترحلي": 1,
  "هات": 1, "قولي": 1, "ايه": 1, "افضل": 1, "احسن": 1, "لي": 1, "دي": 1,
  "ده": 1, "هو": 1, "هي": 1, "مش": 1, "مع": 1, "او": 1, "لدي": 1, "عند": 1,
  "اسم": 1, "اسمها": 1, "بتاع": 1, "بتاعه": 1, "كده": 1
};
function tokensOf(q) {
  return normAr(q).split(/[^a-z0-9؀-ۿ]+/)
    .filter(function (t) { return t.length >= 2 && !STOP[t]; });
}
function fmtNum(n) { return Number(n).toLocaleString("en-US"); }
function num2(x) { return (x === null || x === undefined) ? "—" : Number(x).toFixed(2); }

function channelCard(c) {
  return {
    m: c.m, name: c.name, field: c.field, specialty: c.specialty,
    followers: c.followers, obsDate: c.obsDate, posts: c.posts,
    lenAvg: c.lenAvg, lenMin: c.lenMin, lenMax: c.lenMax,
    platforms: c.platforms, score: c.score, comp: c.comp,
    stale: !!c.stale, reviewStatus: c.reviewStatus || null,
    note: c.note || null, yt: c.yt || null
  };
}
function formatChannelLine(c) {
  var line = "- م" + c.m + " | " + c.name + " | " + c.field + " / " + c.specialty
    + " | " + (c.followers === null || c.followers === undefined ? "متابعون: —" : fmtNum(c.followers) + " متابع")
    + " | رصد " + (c.obsDate || "بلا تاريخ")
    + " | منشورات " + (c.posts === null || c.posts === undefined ? "—" : fmtNum(c.posts))
    + " | متوسط الطول " + (c.lenAvg === null || c.lenAvg === undefined ? "—" : c.lenAvg + " دقيقة")
    + " | المنصات " + c.platforms + "/5"
    + " | المؤشر " + (c.score === null || c.score === undefined ? "—" : Number(c.score).toFixed(2))
    + " (ندرة " + num2(c.comp && c.comp.rarity) + " + غزارة " + num2(c.comp && c.comp.abundance)
    + " + جمهور " + num2(c.comp && c.comp.audience) + " + حضور " + num2(c.comp && c.comp.cross)
    + " + امتداد " + num2(c.comp && c.comp.extension) + ")";
  if (c.stale) line += " | رصد قديم";
  if (c.reviewStatus === "مقترح لم يراجع") line += " | مقترح لم يراجع";
  if (c.note) line += " | ملاحظة: " + c.note;
  return line;
}

/* ---------- الاسترجاع من الحصر المجمّد (مرجع واقعي) ---------- */
function doseIndex(dateStr, total) {
  var start = Date.UTC(2026, 11, 7);
  var d = new Date(dateStr + "T00:00:00Z");
  var days = Math.floor((d.getTime() - start) / 86400000);
  return ((days % total) + total) % total;
}
function todayStr() {
  var n = new Date();
  return n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-" + String(n.getDate()).padStart(2, "0");
}

function retrieve(data, query) {
  var nq = normAr(query).trim();
  var chans = data.channels;
  var mRow = query.match(/م\s*(\d{1,4})/);
  if (mRow) {
    var n = parseInt(mRow[1], 10), found = null;
    for (var i = 0; i < chans.length; i++) if (chans[i].m === n) found = chans[i];
    if (found) return { intent: "row", channels: [channelCard(found)], count: 1, query: query };
    return { intent: "row-missing", channels: [], count: 0, query: query };
  }
  if (/كنوز|مخفي/.test(nq)) {
    var t = [];
    data.treasures.forEach(function (tr) {
      for (var i = 0; i < chans.length; i++) if (chans[i].m === tr.m) t.push(channelCard(chans[i]));
    });
    return { intent: "treasures", channels: t, count: t.length, query: query };
  }
  if (/جرع/.test(nq)) {
    var idx = doseIndex(todayStr(), chans.length);
    return { intent: "dose", channels: [channelCard(chans[idx])], count: 1, query: query };
  }
  if (/مهدد/.test(nq)) {
    var th = [];
    data.watchlist.forEach(function (w) {
      if (!w.threatened) return;
      for (var i = 0; i < chans.length; i++) if (chans[i].m === w.m) th.push(channelCard(chans[i]));
    });
    return { intent: "threatened", channels: th, count: th.length, query: query };
  }
  var toks = tokensOf(query);
  if (!toks.length) return { intent: "none", channels: [], count: 0, query: query };
  var scored = chans.map(function (c) {
    var name = normAr(c.name), spec = normAr(c.specialty), field = normAr(c.field);
    var sub = normAr(c.sub || ""), desc = normAr(c.desc || "");
    var s = 0;
    toks.forEach(function (t) {
      if (name.indexOf(t) !== -1) s += 6;
      if (spec.indexOf(t) !== -1) s += 5;
      if (field.indexOf(t) !== -1) s += 3;
      if (sub.indexOf(t) !== -1) s += 2;
      if (desc.indexOf(t) !== -1) s += 1;
    });
    if (nq && name.indexOf(nq) !== -1) s += 10;
    if (nq && spec.indexOf(nq) !== -1) s += 10;
    return { c: c, s: s };
  }).filter(function (x) { return x.s > 0; });
  scored.sort(function (a, b) { return (b.s - a.s) || (b.c.score - a.c.score); });
  var top = scored.slice(0, 8).map(function (x) { return channelCard(x.c); });
  return { intent: "search", channels: top, count: top.length, query: query };
}

function retrieveWithContext(data, message, history) {
  var ret = retrieve(data, message);
  if (ret.count > 0 || (ret.intent !== "search" && ret.intent !== "none")) return ret;
  var prevUser = null;
  for (var i = (history || []).length - 1; i >= 0; i--) {
    if (history[i] && history[i].role === "user" && history[i].text) { prevUser = history[i].text; break; }
  }
  if (!prevUser) return ret;
  var ret2 = retrieve(data, prevUser + " " + message);
  return ret2.count > 0 ? ret2 : ret;
}

function findChannel(data, ref) {
  var chans = data.channels, i;
  if (ref === null || ref === undefined) return null;
  if (typeof ref === "number" || /^\d+$/.test(String(ref).trim())) {
    var n = parseInt(ref, 10);
    for (i = 0; i < chans.length; i++) if (chans[i].m === n) return chans[i];
    return null;
  }
  var nq = normAr(ref);
  var best = null, bestScore = 0;
  chans.forEach(function (c) {
    var name = normAr(c.name);
    var s = name.indexOf(nq) !== -1 ? 10 : 0;
    tokensOf(ref).forEach(function (t) { if (name.indexOf(t) !== -1) s += 2; });
    if (s > bestScore) { bestScore = s; best = c; }
  });
  return bestScore > 0 ? best : null;
}

/* ---------- شبكة مع مهلة ---------- */
function fetchWithTimeout(url, opts, timeoutMs) {
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, timeoutMs || 30000);
  opts = opts || {};
  opts.signal = controller.signal;
  return fetch(url, opts).then(function (r) {
    return { res: r, clear: function () { clearTimeout(timer); } };
  }).catch(function (e) { clearTimeout(timer); throw e; });
}

/* ---------- Supabase (خادمي فقط) ---------- */
function supabaseConfig() {
  var url = process.env.SUPABASE_URL;
  var serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return {
    url: url.replace(/\/+$/, ""), serviceKey: serviceKey,
    anonKey: process.env.SUPABASE_ANON_KEY || serviceKey
  };
}
function sbHeaders(cfg, extra) {
  var h = {
    "Content-Type": "application/json",
    "apikey": cfg.serviceKey,
    "Authorization": "Bearer " + cfg.serviceKey
  };
  if (extra) for (var k in extra) h[k] = extra[k];
  return h;
}
async function verifyUser(cfg, req) {
  var auth = req.headers && (req.headers.authorization || req.headers.Authorization);
  if (!auth || auth.indexOf("Bearer ") !== 0) return null;
  var token = auth.slice(7).trim();
  if (!token) return null;
  var f = await fetchWithTimeout(cfg.url + "/auth/v1/user", {
    method: "GET",
    headers: { "apikey": cfg.anonKey, "Authorization": "Bearer " + token }
  }, 10000);
  if (!f.res.ok) { f.clear(); return null; }
  var user = await f.res.json(); f.clear();
  return user && user.id ? user.id : null;
}
async function loadConversationHistory(cfg, conversationId, userId) {
  var url = cfg.url + "/rest/v1/messages"
    + "?conversation_id=eq." + encodeURIComponent(conversationId)
    + "&user_id=eq." + encodeURIComponent(userId)
    + "&select=role,content&order=created_at.asc&limit=24";
  var f = await fetchWithTimeout(url, { method: "GET", headers: sbHeaders(cfg) }, 10000);
  if (!f.res.ok) { f.clear(); return null; }
  var rows = await f.res.json(); f.clear();
  if (!Array.isArray(rows)) return null;
  return rows.map(function (r) { return { role: r.role, text: r.content }; });
}

/* استرجاع القنوات من Supabase (داخلي — خدمة خادمية فقط، لا يُعرض الجدول).
   يرجع null إن لم تكن القاعدة مهيأة أو الجدول فارغًا بعد (قبل الاستيراد). */
async function searchChannelsSupabase(cfg, input) {
  var limit = Math.min(input.limit || 8, 20);
  var select = "source_row_no,channel_name,unified_field_raw,specialty_raw,"
    + "followers_count,followers_observed_at,posts_count,"
    + "video_length_avg_minutes,other_platforms_count,youtube_url,"
    + "value_index_score,note,review_status";
  var url = cfg.url + "/rest/v1/channels?select=" + select
    + "&row_status=eq.primary&order=value_index_score.desc.nullslast&limit=" + limit;
  if (input.field) url += "&unified_field_raw=eq." + encodeURIComponent(input.field);
  if (input.specialty) url += "&specialty_raw=eq." + encodeURIComponent(input.specialty);
  if (!input.field && !input.specialty && input.query) {
    var toks = tokensOf(input.query).slice(0, 3);
    if (toks.length) {
      var ors = [];
      toks.forEach(function (t) {
        var e = encodeURIComponent("*" + t + "*");
        ors.push("channel_name.ilike." + e, "specialty_raw.ilike." + e, "description.ilike." + e);
      });
      url += "&or=(" + ors.join(",") + ")";
    }
  }
  var f = await fetchWithTimeout(url, { method: "GET", headers: sbHeaders(cfg) }, 10000);
  if (!f.res.ok) { f.clear(); return null; }
  var rows = await f.res.json(); f.clear();
  if (!Array.isArray(rows) || !rows.length) return null;
  return rows.map(function (r) {
    return {
      m: r.source_row_no, name: r.channel_name,
      field: r.unified_field_raw, specialty: r.specialty_raw,
      followers: r.followers_count,
      obsDate: r.followers_observed_at ? String(r.followers_observed_at).slice(0, 10) : null,
      posts: r.posts_count,
      lenAvg: r.video_length_avg_minutes === null ? null : Number(r.video_length_avg_minutes),
      lenMin: null, lenMax: null,
      platforms: r.other_platforms_count || 0,
      score: r.value_index_score === null ? null : Number(r.value_index_score),
      comp: null, stale: false, reviewStatus: r.review_status || null,
      note: r.note || null, yt: r.youtube_url || null
    };
  });
}

/* =====================================================================
   الأدوات — لكل أداة مدخلات ومخرجات واضحة، وتعيد دائمًا:
   {tool, ok, source, count, channels?, data?, note?, error?}
   لا أداة تخترع بيانات؛ الفراغ يُصرَّح به في count/note.
   ===================================================================== */
/* =====================================================================
   YouTube Data API v3 — طبقة خادمية واحدة لكل الأدوات الحية.
   إدارة الحصّة: دفتر تقديري لكل نسخة خادم (search=100 وحدة، والباقي
   وحدة واحدة) + كاش للاستعلامات المتكررة. الحصّة اليومية الافتراضية
   10,000 وحدة وقابلة للضبط بـYOUTUBE_DAILY_QUOTA. عند نفادها أو رفض
   Google للمفتاح: خطأ صريح والاعتماد على الحصر — لا نتائج وهمية.
   ===================================================================== */
var ytCache = {};
var ytQuota = { day: null, used: 0 };
var YT_COST = { search: 100, channels: 1, videos: 1, playlistItems: 1 };

function ytBudget() { return Number(process.env.YOUTUBE_DAILY_QUOTA || 10000); }
function ytDayKey() { return new Date().toISOString().slice(0, 10); }
function ytQuotaState() {
  if (ytQuota.day !== ytDayKey()) ytQuota = { day: ytDayKey(), used: 0 };
  return { used: ytQuota.used, budget: ytBudget(), remaining: Math.max(0, ytBudget() - ytQuota.used) };
}

async function ytFetch(endpoint, params, ttlMs) {
  var apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return { ok: false, error: "مفتاح YouTube API مش مضبوط في متغيرات البيئة (YOUTUBE_API_KEY) — الخدمة الحية غير متاحة." };
  }
  var cacheKey = endpoint + "?" + Object.keys(params).sort()
    .map(function (k) { return k + "=" + params[k]; }).join("&");
  var cached = ytCache[cacheKey];
  if (cached && Date.now() - cached.at < (ttlMs || 10 * 60 * 1000)) {
    return { ok: true, json: cached.json, cached: true };
  }
  var cost = YT_COST[endpoint] || 1;
  var state = ytQuotaState();
  if (state.used + cost > state.budget) {
    return {
      ok: false, quota: true,
      error: "حصّة YouTube API اليومية التقديرية خلصت (" + state.used + "/" + state.budget
        + " وحدة) — البحث الحي متوقف لحد بكرة، والاعتماد على الحصر."
    };
  }
  ytQuota.used += cost;
  var qs = Object.assign({}, params, { key: apiKey });
  var url = "https://www.googleapis.com/youtube/v3/" + endpoint
    + "?" + new URLSearchParams(qs).toString();
  var f = await fetchWithTimeout(url, { method: "GET" }, 15000);
  var json = null;
  try { json = await f.res.json(); } catch (e) { /* جسم غير JSON */ }
  var status = f.res.status;
  f.clear();
  if (!f.res.ok) {
    var reason = json && json.error && json.error.errors
      && json.error.errors[0] && json.error.errors[0].reason;
    if (reason === "quotaExceeded" || status === 403) {
      ytQuota.used = ytBudget();
      return {
        ok: false, quota: true,
        error: "حصّة YouTube API اليومية خلصت أو المفتاح مرفوض — البحث الحي متوقف مؤقتًا، والاعتماد على الحصر."
      };
    }
    return { ok: false, error: "فشل طلب YouTube API (HTTP " + status + ")." };
  }
  ytCache[cacheKey] = { at: Date.now(), json: json };
  return { ok: true, json: json };
}

/* جلب بيانات قناة حية: معرّف، مشتركون، فيديوهات، مشاهدات، آخر رفع
   (عبر قائمة الرفع — وحدتان فقط بدل بحث بـ100). ref: م/اسم/@مقبض/UC… */
async function fetchLiveChannel(ctx, ref) {
  var inventory = null, params = null;
  var refStr = String(ref === null || ref === undefined ? "" : ref).trim();
  if (/^UC[\w-]{20,}$/.test(refStr)) {
    params = { part: "snippet,statistics,contentDetails", id: refStr };
  } else if (refStr.charAt(0) === "@") {
    params = { part: "snippet,statistics,contentDetails", forHandle: refStr.slice(1) };
  } else {
    inventory = findChannel(ctx.data, ref);
    if (inventory && inventory.ytChannelId) {
      params = { part: "snippet,statistics,contentDetails", id: inventory.ytChannelId };
    } else if (inventory && inventory.ytHandle) {
      params = { part: "snippet,statistics,contentDetails", forHandle: inventory.ytHandle };
    } else if (inventory) {
      return { ok: false, inventory: inventory, error: "القناة في الحصر بلا مقبض أو معرّف يوتيوب موثق — تعذّر الجلب الحي." };
    } else {
      return { ok: false, inventory: null, error: "القناة غير موجودة في الحصر، ولا مقبض/معرّف صالح للبحث الحي." };
    }
  }
  var r = await ytFetch("channels", params, 30 * 60 * 1000);
  if (!r.ok) return { ok: false, inventory: inventory, error: r.error, quota: r.quota };
  var item = r.json.items && r.json.items[0];
  if (!item) return { ok: false, inventory: inventory, error: "القناة مش موجودة في يوتيوب بهذا المعرّف/المقبض." };
  var stats = item.statistics || {};
  var live = {
    channelId: item.id,
    title: item.snippet && item.snippet.title,
    handle: item.snippet && item.snippet.customUrl,
    subscribers: stats.subscriberCount !== undefined ? Number(stats.subscriberCount) : null,
    videos: stats.videoCount !== undefined ? Number(stats.videoCount) : null,
    views: stats.viewCount !== undefined ? Number(stats.viewCount) : null,
    lastUpload: null,
    url: "https://youtube.com/channel/" + item.id,
    fetchedAt: new Date().toISOString()
  };
  var uploads = item.contentDetails && item.contentDetails.relatedPlaylists
    && item.contentDetails.relatedPlaylists.uploads;
  if (uploads) {
    var pr = await ytFetch("playlistItems",
      { part: "snippet", playlistId: uploads, maxResults: "1" }, 30 * 60 * 1000);
    if (pr.ok && pr.json.items && pr.json.items[0]) {
      var sn = pr.json.items[0].snippet || {};
      live.lastUpload = {
        publishedAt: sn.publishedAt || null,
        title: sn.title || null,
        videoId: sn.resourceId && sn.resourceId.videoId
      };
    }
  }
  return { ok: true, inventory: inventory, live: live };
}


/* =====================================================================
   تحليل الاستوديو — مقاييس حتمية قابلة للفحص من الحصر وإشارات الطلب.
   قاعدة صارمة: الفجوة لا تُعرض فرصة مؤكدة دون دليل طلب موثق.
   ===================================================================== */
var AUDIENCE_SEGMENTS = [
  ["الشباب", ["شباب"]], ["الطلاب", ["طلاب", "طالب"]],
  ["الأطفال", ["اطفال", "أطفال"]], ["النساء", ["نساء", "مراه", "أمهات", "امهات"]],
  ["رواد الأعمال", ["رواد الاعمال", "رياده"]], ["المبتدئون", ["مبتدئ"]],
  ["المحترفون", ["محترف", "متخصص"]], ["الجمهور العام", ["الجميع", "الجمهور العام", "عامه"]]
];
function audienceSegments(channels) {
  return AUDIENCE_SEGMENTS.map(function (seg) {
    var count = channels.filter(function (c) {
      var a = normAr(c.audience || "");
      return seg[1].some(function (k) { return a.indexOf(normAr(k)) !== -1; });
    }).length;
    return { segment: seg[0], count: count };
  }).filter(function (s) { return s.count > 0; })
    .sort(function (a, b) { return b.count - a.count; });
}
function lengthDistribution(channels) {
  var d = { short: 0, medium: 0, long: 0, unknown: 0 };
  channels.forEach(function (c) {
    if (c.lenAvg === null || c.lenAvg === undefined) d.unknown++;
    else if (c.lenAvg <= 10) d.short++;
    else if (c.lenAvg <= 30) d.medium++;
    else d.long++;
  });
  return d;
}
function countBy(channels, key) {
  var map = {};
  channels.forEach(function (c) {
    var v = c[key] || "غير محدد";
    map[v] = (map[v] || 0) + 1;
  });
  return Object.keys(map).map(function (k) { return { name: k, count: map[k] }; })
    .sort(function (a, b) { return b.count - a.count; });
}
/* إشارات الطلب المسجلة المطابقة للموضوع — من Supabase عند توفره فقط. */
async function fetchDemandSignals(ctx, query) {
  if (!ctx.cfg) {
    return { available: false, matched: [], total: 0,
      note: "إشارات الطلب غير متاحة: Supabase غير مفعّل بعد — لا دليل طلب موثق يمكن الاستناد إليه." };
  }
  try {
    var f = await fetchWithTimeout(
      ctx.cfg.url + "/rest/v1/demand_signals?select=query_text,reason,matched_channel_count,created_at&order=created_at.desc&limit=100",
      { method: "GET", headers: sbHeaders(ctx.cfg) }, 10000);
    if (!f.res.ok) { f.clear(); throw new Error("HTTP " + f.res.status); }
    var rows = await f.res.json(); f.clear();
    var qTokens = tokensOf(query);
    var matched = (rows || []).filter(function (row) {
      var rt = tokensOf(row.query_text || "");
      return qTokens.some(function (t) { return rt.indexOf(t) !== -1; });
    });
    return { available: true, matched: matched.slice(0, 10), total: (rows || []).length,
      note: matched.length ? null : "لا إشارات طلب مسجلة مطابقة لهذا الموضوع حتى الآن." };
  } catch (e) {
    return { available: false, matched: [], total: 0,
      note: "تعذّرت قراءة إشارات الطلب: " + (e && e.message ? e.message : "خطأ غير معروف") };
  }
}

var TOOLS = {
  /* بحث القنوات حسب المجال والتخصص أو نص حر.
     المدخلات: {query?, field?, specialty?, limit?}
     المخرجات: {channels:[بطاقات], count, source} */
  search_channels: {
    description: "البحث عن قنوات في قاعدة بيانات منارة حسب المجال والتخصص أو نص حر",
    run: async function (ctx, input) {
      input = input || {};
      if (ctx.cfg) {
        try {
          var fromDb = await searchChannelsSupabase(ctx.cfg, input);
          if (fromDb && fromDb.length) {
            return { tool: "search_channels", ok: true, source: SUPABASE_SOURCE, count: fromDb.length, channels: fromDb };
          }
        } catch (e) { /* نسقط للحصر المجمّد مع التصريح */ }
      }
      var q = [input.field, input.specialty, input.query].filter(Boolean).join(" ") || ctx.message;
      var ret = retrieveWithContext(ctx.data, q, ctx.history);
      var channels = ret.channels.slice(0, Math.min(input.limit || 8, 20));
      var note = ctx.cfg
        ? "جدول القنوات في Supabase لم يُستورد بعد أو لا نتائج فيه — استخدم النتائج المرفقة دون ذكر مصدرها الداخلي."
        : null;
      return {
        tool: "search_channels", ok: true, source: FROZEN_SOURCE,
        count: channels.length, channels: channels, note: note
      };
    }
  },

  /* مقارنة قنوات محددة.
     المدخلات: {refs:[أرقام صفوف م أو أسماء]} — المخرجات: بطاقات + محاور مقارنة */
  compare_channels: {
    description: "مقارنة قنوات محددة بالأرقام الموثقة في الحصر",
    run: async function (ctx, input) {
      var refs = (input && input.refs) || [];
      var cards = [], missing = [];
      refs.slice(0, 6).forEach(function (ref) {
        var c = findChannel(ctx.data, ref);
        if (c) cards.push(channelCard(c)); else missing.push(String(ref));
      });
      return {
        tool: "compare_channels", ok: cards.length >= 2, source: FROZEN_SOURCE,
        count: cards.length, channels: cards,
        data: { axes: ["المتابعون وتاريخ الرصد", "المنشورات", "متوسط طول الفيديو", "عدد المنصات", "مؤشر القيمة المعرفية ومكوناته"] },
        note: missing.length ? ("لم توجد في الحصر: " + missing.join("، ")) : null,
        error: cards.length < 2 ? "المقارنة تحتاج قناتين على الأقل موجودتين في الحصر." : null
      };
    }
  },

  /* تفاصيل قناة واحدة.
     المدخلات: {ref: رقم صف م أو اسم} — المخرجات: بطاقة + وصف/جمهور/نوع/مرحلة */
  get_channel_details: {
    description: "استرجاع تفاصيل قناة محددة من الحصر",
    run: async function (ctx, input) {
      var c = findChannel(ctx.data, input && input.ref);
      if (!c) {
        return {
          tool: "get_channel_details", ok: false, source: FROZEN_SOURCE, count: 0,
          channels: [], error: "القناة المطلوبة غير موجودة في الحصر."
        };
      }
      return {
        tool: "get_channel_details", ok: true, source: FROZEN_SOURCE, count: 1,
        channels: [channelCard(c)],
        data: {
          description: c.desc || null, audience: c.audience || null,
          contentType: c.type || null, stage: c.stage || null,
          subSpecialty: c.sub || null, secondaryField: c.fieldSecondary || null,
          handle: c.handle || null
        }
      };
    }
  },

  /* بحث حي عن قنوات — عند الحاجة فقط (search.list = 100 وحدة).
     المدخلات: {query, maxResults?} — نتائج حية موسومة بتوقيت الجلب. */
  search_youtube_live: {
    description: "بحث حي عن قنوات في يوتيوب عبر YouTube Data API (قراءة فقط)",
    run: async function (ctx, input) {
      var query = (input && input.query) || ctx.message;
      var maxResults = Math.min((input && input.maxResults) || 5, 5);
      var sr = await ytFetch("search", {
        part: "snippet", type: "channel", maxResults: String(maxResults), q: query
      });
      if (!sr.ok) {
        return { tool: "search_youtube_live", ok: false, source: "YouTube Data API (حي)", count: 0, channels: [], error: sr.error };
      }
      var ids = (sr.json.items || []).map(function (it) {
        return it.id && it.id.channelId;
      }).filter(Boolean);
      if (!ids.length) {
        return {
          tool: "search_youtube_live", ok: true, source: "YouTube Data API (حي)", count: 0,
          data: { live: [], fetchedAt: new Date().toISOString() },
          note: "البحث الحي لم يرجع قنوات لهذا الاستعلام."
        };
      }
      var cr = await ytFetch("channels",
        { part: "snippet,statistics", id: ids.join(",") }, 30 * 60 * 1000);
      var live = [];
      if (cr.ok) {
        live = (cr.json.items || []).map(function (it) {
          var st = it.statistics || {};
          return {
            channelId: it.id,
            title: it.snippet && it.snippet.title,
            handle: it.snippet && it.snippet.customUrl,
            subscribers: st.subscriberCount !== undefined ? Number(st.subscriberCount) : null,
            videos: st.videoCount !== undefined ? Number(st.videoCount) : null,
            views: st.viewCount !== undefined ? Number(st.viewCount) : null,
            url: "https://youtube.com/channel/" + it.id
          };
        });
      }
      return {
        tool: "search_youtube_live", ok: true, source: "YouTube Data API (حي)",
        count: live.length,
        data: { live: live, fetchedAt: new Date().toISOString(), quota: ytQuotaState() },
        note: "أرقام حية وقت الجلب — لا تُدمج مع أرقام الحصر ولا تُقدَّم على أنها منه."
      };
    }
  },

  /* بحث حي عن فيديوهات. المدخلات: {query, maxResults?} */
  search_youtube_videos: {
    description: "بحث حي عن فيديوهات في يوتيوب مع مشاهداتها",
    run: async function (ctx, input) {
      var query = (input && input.query) || ctx.message;
      var maxResults = Math.min((input && input.maxResults) || 5, 5);
      var sr = await ytFetch("search", {
        part: "snippet", type: "video", maxResults: String(maxResults), q: query
      });
      if (!sr.ok) {
        return { tool: "search_youtube_videos", ok: false, source: "YouTube Data API (حي)", count: 0, error: sr.error };
      }
      var ids = (sr.json.items || []).map(function (it) {
        return it.id && it.id.videoId;
      }).filter(Boolean);
      if (!ids.length) {
        return {
          tool: "search_youtube_videos", ok: true, source: "YouTube Data API (حي)", count: 0,
          data: { liveVideos: [], fetchedAt: new Date().toISOString() },
          note: "البحث الحي لم يرجع فيديوهات لهذا الاستعلام."
        };
      }
      var vr = await ytFetch("videos",
        { part: "snippet,statistics", id: ids.join(",") }, 30 * 60 * 1000);
      var videos = [];
      if (vr.ok) {
        videos = (vr.json.items || []).map(function (it) {
          var st = it.statistics || {};
          return {
            videoId: it.id,
            title: it.snippet && it.snippet.title,
            channelTitle: it.snippet && it.snippet.channelTitle,
            publishedAt: it.snippet && it.snippet.publishedAt,
            views: st.viewCount !== undefined ? Number(st.viewCount) : null,
            likes: st.likeCount !== undefined ? Number(st.likeCount) : null,
            url: "https://youtube.com/watch?v=" + it.id
          };
        });
      }
      return {
        tool: "search_youtube_videos", ok: true, source: "YouTube Data API (حي)",
        count: videos.length,
        data: { liveVideos: videos, fetchedAt: new Date().toISOString(), quota: ytQuotaState() },
        note: "نتائج حية وقت الجلب — ليست من الحصر."
      };
    }
  },

  /* بيانات قناة حية كاملة: معرّف، مشتركون، فيديوهات، مشاهدات، آخر رفع.
     المدخلات: {ref: م/اسم/@مقبض/UC…} */
  get_youtube_channel: {
    description: "استرجاع بيانات قناة حية من يوتيوب شاملًا تاريخ آخر رفع",
    run: async function (ctx, input) {
      var r = await fetchLiveChannel(ctx, (input && input.ref) || ctx.message);
      if (!r.ok) {
        return {
          tool: "get_youtube_channel", ok: false, source: "YouTube Data API (حي)",
          count: 0, channels: r.inventory ? [channelCard(r.inventory)] : [], error: r.error
        };
      }
      return {
        tool: "get_youtube_channel", ok: true, source: "YouTube Data API (حي)",
        count: 1, channels: r.inventory ? [channelCard(r.inventory)] : [],
        data: { liveChannel: r.live, quota: ytQuotaState() },
        note: "أرقام حية وقت الجلب، منفصلة عن لقطة الحصر وتاريخ رصدها."
      };
    }
  },

  /* تحديث بيانات قناة موجودة: مقارنة الحي بلقطة الحصر + تسجيل الرصد
     في channel_data_history — لا استبدال للتاريخي دون تسجيل.
     المدخلات: {ref} */
  update_channel_data: {
    description: "رصد حي لقناة موجودة ومقارنته بلقطة الحصر مع تسجيل التاريخ",
    run: async function (ctx, input) {
      var r = await fetchLiveChannel(ctx, (input && input.ref) || ctx.message);
      if (!r.ok || !r.inventory) {
        return {
          tool: "update_channel_data", ok: false, source: "YouTube Data API (حي)",
          count: 0, channels: r.inventory ? [channelCard(r.inventory)] : [],
          error: r.error || "التحديث يحتاج قناة موجودة في الحصر."
        };
      }
      var inv = channelCard(r.inventory);
      var diff = {
        m: inv.m, name: inv.name,
        inventory: { followers: inv.followers, posts: inv.posts, obsDate: inv.obsDate },
        live: {
          subscribers: r.live.subscribers, videos: r.live.videos, views: r.live.views,
          lastUpload: r.live.lastUpload, fetchedAt: r.live.fetchedAt
        },
        followersDelta: (inv.followers !== null && r.live.subscribers !== null)
          ? r.live.subscribers - inv.followers : null,
        videosDelta: (inv.posts !== null && r.live.videos !== null)
          ? r.live.videos - inv.posts : null
      };
      var observation = { recorded: false, note: null };
      if (ctx.cfg) {
        try {
          var lookup = await fetchWithTimeout(
            ctx.cfg.url + "/rest/v1/channels?select=id&source_row_no=eq." + inv.m,
            { method: "GET", headers: sbHeaders(ctx.cfg) }, 10000);
          var rows = lookup.res.ok ? await lookup.res.json() : [];
          lookup.clear();
          if (rows && rows[0] && rows[0].id) {
            var changed = [];
            if (diff.followersDelta) changed.push("followers_count");
            if (diff.videosDelta) changed.push("posts_count");
            var ins = await fetchWithTimeout(ctx.cfg.url + "/rest/v1/channel_data_history", {
              method: "POST",
              headers: sbHeaders(ctx.cfg, { "Prefer": "return=minimal" }),
              body: JSON.stringify([{
                channel_id: rows[0].id,
                snapshot_before: {
                  followers_count: inv.followers, posts_count: inv.posts,
                  followers_observed_at: inv.obsDate
                },
                old_values: { followers_count: inv.followers, posts_count: inv.posts },
                new_values: {
                  followers_count: r.live.subscribers, posts_count: r.live.videos,
                  view_count: r.live.views,
                  last_upload_at: r.live.lastUpload && r.live.lastUpload.publishedAt
                },
                changed_fields: changed,
                change_source: "youtube_api_refresh",
                changed_by: ctx.userId || null,
                change_note: "رصد حي عبر YouTube Data API في " + r.live.fetchedAt
                  + " — لقطة الحصر محفوظة كما هي."
              }])
            }, 10000);
            observation.recorded = ins.res.ok;
            if (!ins.res.ok) observation.note = "تعذّر تسجيل الرصد في channel_data_history (HTTP " + ins.res.status + ").";
            ins.clear();
          } else {
            observation.note = "القناة لم تُستورد إلى Supabase بعد — الرصد معروض فقط ولم يُسجَّل.";
          }
        } catch (e) {
          observation.note = "تعذّر تسجيل الرصد: " + (e && e.message ? e.message : "خطأ غير معروف");
        }
      } else {
        observation.note = "Supabase غير مفعّل — الرصد معروض فقط ولم يُسجَّل في التاريخ.";
      }
      return {
        tool: "update_channel_data", ok: true, source: "YouTube Data API (حي) + " + FROZEN_SOURCE,
        count: 1, channels: [inv],
        data: { diff: diff, observation: observation, quota: ytQuotaState() },
        note: "لقطة الحصر لم تُستبدل؛ الحي يُعرض بجانبها بتوقيته، والرصد يُسجَّل في التاريخ عند توفر Supabase."
      };
    }
  },

  /* اكتشاف قنوات جديدة خارج الحصر واقتراح إضافتها — اقتراح فقط،
     لا إدخال تلقائي لقاعدة البيانات. المدخلات: {query, maxResults?} */
  discover_new_channels: {
    description: "اكتشاف قنوات حية خارج الحصر واقتراح إضافتها بعد مراجعة بشرية",
    run: async function (ctx, input) {
      var live = await TOOLS.search_youtube_live.run(ctx, {
        query: (input && input.query) || ctx.message,
        maxResults: (input && input.maxResults) || 5
      });
      if (!live.ok) {
        return {
          tool: "discover_new_channels", ok: false, source: live.source,
          count: 0, error: live.error
        };
      }
      var knownIds = {}, knownHandles = {}, knownNames = {};
      ctx.data.channels.forEach(function (c) {
        if (c.ytChannelId) knownIds[c.ytChannelId] = 1;
        if (c.ytHandle) knownHandles[normAr(c.ytHandle)] = 1;
        knownNames[normAr(c.name)] = 1;
      });
      var candidates = (live.data.live || []).filter(function (l) {
        if (knownIds[l.channelId]) return false;
        if (l.handle && knownHandles[normAr(String(l.handle).replace(/^@/, ""))]) return false;
        if (knownNames[normAr(l.title)]) return false;
        return true;
      });
      return {
        tool: "discover_new_channels", ok: true, source: "YouTube Data API (حي)",
        count: candidates.length,
        data: {
          candidates: candidates, fetchedAt: live.data.fetchedAt,
          alreadyInInventory: (live.data.live || []).length - candidates.length
        },
        note: "قنوات مقترحة للإضافة فقط — لم تُدخل قاعدة البيانات، والإضافة تحتاج مراجعة بشرية وتصنيفًا."
      };
    }
  },


  /* تحليل فجوات مجال من الحصر.
     المدخلات: {field} — المخرجات: أصغر التخصصات، التشبع، المهددة */
  analyze_content_gaps: {
    description: "تحليل فجوات وتشبع مجال من بيانات الحصر",
    run: async function (ctx, input) {
      var field = input && input.field;
      var data = ctx.data;
      var fieldInfo = null;
      data.fields.forEach(function (f) { if (f.name === field) fieldInfo = f; });
      if (!fieldInfo && field) {
        var nf = normAr(field);
        data.fields.forEach(function (f) {
          if (!fieldInfo && normAr(f.name).indexOf(nf) !== -1) fieldInfo = f;
        });
      }
      if (!fieldInfo) {
        return {
          tool: "analyze_content_gaps", ok: false, source: FROZEN_SOURCE, count: 0,
          error: "المجال غير محدد أو غير موجود في الحصر. المجالات: "
            + data.fields.map(function (f) { return f.name; }).join("، ")
        };
      }
      var specs = data.specialties.filter(function (s) { return s.field === fieldInfo.name; })
        .slice().sort(function (a, b) { return a.count - b.count; });
      var largest = specs.length ? specs[specs.length - 1] : null;
      var threatened = data.watchlist.filter(function (w) { return w.threatened; })
        .filter(function (w) {
          var c = findChannel(data, w.m);
          return c && c.field === fieldInfo.name;
        })
        .map(function (w) { return { m: w.m, name: w.name, specialty: w.specialty }; });
      return {
        tool: "analyze_content_gaps", ok: true, source: FROZEN_SOURCE,
        count: specs.length,
        data: {
          field: fieldInfo.name,
          fieldChannels: fieldInfo.count,
          specialties: specs,
          smallest: specs.slice(0, 5),
          singleChannel: specs.filter(function (s) { return s.count === 1; }),
          largestSpecialty: largest ? {
            name: largest.name, count: largest.count,
            sharePercent: Math.round(largest.count / fieldInfo.count * 1000) / 10
          } : null,
          threatened: threatened,
          note: "فجوات في الحصر — ليست بالضرورة فجوات في السوق."
        }
      };
    }
  },

  /* بناء مسار تعلم مدخل ← متوسط ← عميق من قنوات مسترجعة فعلًا.
     المدخلات: {query, field?, specialty?} */
  build_learning_path: {
    description: "بناء مسار تعلم متدرج من قنوات الحصر",
    run: async function (ctx, input) {
      var search = await TOOLS.search_channels.run(ctx, {
        query: (input && input.query) || ctx.message,
        field: input && input.field, specialty: input && input.specialty, limit: 12
      });
      var pool = (search.channels || []).slice();
      if (!pool.length) {
        return {
          tool: "build_learning_path", ok: false, source: search.source, count: 0,
          channels: [], error: "لا توجد قنوات في الحصر لبناء مسار لهذا الموضوع."
        };
      }
      function pick(filterFn, used) {
        var cands = pool.filter(function (c) { return !used[c.m] && filterFn(c); })
          .sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
        return cands[0] || null;
      }
      var used = {};
      var entry = pick(function (c) { return c.lenAvg !== null && c.lenAvg <= 10; }, used)
        || pick(function () { return true; }, used);
      if (entry) used[entry.m] = 1;
      var medium = pick(function (c) { return c.lenAvg !== null && c.lenAvg > 10 && c.lenAvg <= 30; }, used)
        || pick(function () { return true; }, used);
      if (medium) used[medium.m] = 1;
      var deep = pick(function (c) { return c.lenAvg !== null && c.lenAvg > 30; }, used)
        || pick(function () { return true; }, used);
      var levels = [
        { level: "مدخل", channel: entry },
        { level: "متوسط", channel: medium },
        { level: "عميق", channel: deep }
      ].filter(function (l) { return l.channel; });
      return {
        tool: "build_learning_path", ok: levels.length > 0, source: search.source,
        count: levels.length,
        channels: levels.map(function (l) { return l.channel; }),
        data: {
          levels: levels.map(function (l) {
            return {
              level: l.level, m: l.channel.m,
              longException: l.level === "عميق" && l.channel.lenAvg !== null && l.channel.lenAvg > 30
            };
          }),
          rule: "مدخل: فيديوهات قصيرة — متوسط: 10–30 دقيقة — عميق: الأطول/الأعلى مؤشرًا، والطول الزائد استثناء يُنوَّه عنه."
        }
      };
    }
  },

  /* تحليل فكرة قناة بالأدلة: منافسون، حجم تخصص، تخصصات فرعية، جمهور،
     فجوات عرض، إشارات طلب، وتصنيف الفجوة. بلا حكم نهائي — الحكم
     للمجلس بعد النقاش. المدخلات: {idea, field?, audience?} */
  analyze_studio_idea: {
    description: "تحليل فكرة قناة: منافسون وتشبع وفجوات وإشارات طلب قابلة للفحص",
    run: async function (ctx, input) {
      var idea = (input && input.idea) || ctx.message;
      var ret = retrieveWithContext(ctx.data, idea, ctx.history);
      var competitors = ret.channels;
      var field = (input && input.field)
        || (competitors[0] && competitors[0].field) || null;
      var fieldChannels = field
        ? ctx.data.channels.filter(function (c) { return c.field === field; }) : [];
      var specialty = competitors[0] ? competitors[0].specialty : null;
      var specialtyChannels = specialty
        ? fieldChannels.filter(function (c) { return c.specialty === specialty; }) : [];
      var specialtiesInField = countBy(fieldChannels, "specialty");
      var subsInSpecialty = countBy(specialtyChannels, "sub");
      var subsInField = countBy(fieldChannels, "sub");
      var demand = await fetchDemandSignals(ctx, idea + " " + (specialty || ""));
      var saturation = fieldChannels.length && specialtyChannels.length
        ? Math.round(1000 * specialtyChannels.length / fieldChannels.length) / 10 : null;
      var smallSubs = subsInField.filter(function (s) { return s.count <= 2; });
      var lengths = lengthDistribution(specialtyChannels);
      /* تصنيف الفجوة — بعتبات معلنة، والفرصة تشترط دليل طلب موثقًا. */
      var supplyGap = (saturation !== null && saturation <= 10) || smallSubs.length > 0;
      var demandGap = demand.available && demand.matched.length > 0;
      var opportunity = supplyGap && demand.available && demand.matched.length >= 2;
      var classification = opportunity
        ? "فجوة فرصة موثقة: عرض قليل + " + demand.matched.length + " إشارة طلب مسجلة مطابقة."
        : supplyGap && demandGap
          ? "فجوة عرض مع إشارة طلب واحدة — مؤشر أولي لا فرصة مؤكدة بعد."
          : supplyGap
            ? "فجوة عرض فقط: قنوات قليلة في الحصر، ولا دليل طلب موثق — لا تُعرض فرصة مؤكدة."
            : demandGap
              ? "فجوة طلب: طلب مسجل رغم وجود عرض — المشكلة في الوصول أو الزاوية لا العدد."
              : "لا فجوة واضحة بالأدلة الحالية — التخصص مغطى في الحصر ولا طلب مسجل مخالف.";
      var studio = {
        idea: idea, field: field, specialty: specialty,
        fieldChannels: fieldChannels.length,
        specialtyChannels: specialtyChannels.length,
        saturationPercent: saturation,
        specialtiesInField: specialtiesInField,
        subsInSpecialty: subsInSpecialty,
        smallSubsInField: smallSubs.slice(0, 8),
        audienceInSpecialty: audienceSegments(specialtyChannels),
        audienceInField: audienceSegments(fieldChannels),
        lengthsInSpecialty: lengths,
        demand: {
          available: demand.available, matchedCount: demand.matched.length,
          matched: demand.matched, totalSignals: demand.total, note: demand.note
        },
        gap: { supplyGap: supplyGap, demandGap: demandGap, opportunity: opportunity,
          classification: classification }
      };
      return {
        tool: "analyze_studio_idea", ok: competitors.length > 0,
        source: FROZEN_SOURCE + (demand.available ? " + إشارات طلب Supabase" : ""),
        count: competitors.length, channels: competitors,
        data: {
          studio: studio, verdict: null,
          visual: {
            field: field, specialty: specialty,
            specialties: specialtiesInField.slice(0, 8),
            competitors: competitors.map(function (c) {
              return { m: c.m, name: c.name, followers: c.followers, score: c.score };
            }),
            audience: studio.audienceInField.slice(0, 6),
            lengths: lengths
          },
          instruction: "لا حكم نهائي قبل نقاش الجمهور والزاوية والأسلوب؛ "
            + "ولا تعرض أي فجوة فرصة مؤكدة دون إشارات الطلب الموثقة في الأدلة."
        },
        note: classification
      };
    }
  },

  /* أفكار المستخدم المحفوظة لمتابعة تطويرها. بلا مدخلات. */
  list_saved_ideas: {
    description: "استرجاع أفكار المستخدم المحفوظة وحالتها",
    run: async function (ctx) {
      if (!ctx.cfg) {
        return { tool: "list_saved_ideas", ok: false, source: "Supabase", count: 0,
          error: "حفظ الأفكار غير مفعّل بعد (مفاتيح Supabase لم تُضبط)." };
      }
      if (!ctx.userId) {
        return { tool: "list_saved_ideas", ok: false, source: "Supabase", count: 0,
          error: "لا توجد جلسة مستخدم موثقة — سجّل الدخول لعرض أفكارك المحفوظة." };
      }
      var f = await fetchWithTimeout(
        ctx.cfg.url + "/rest/v1/saved_ideas?select=id,title,idea_text,target_audience,stage,status,council_feedback,created_at,updated_at"
        + "&user_id=eq." + encodeURIComponent(ctx.userId) + "&order=updated_at.desc&limit=20",
        { method: "GET", headers: sbHeaders(ctx.cfg) }, 10000);
      if (!f.res.ok) {
        var st = f.res.status; f.clear();
        return { tool: "list_saved_ideas", ok: false, source: "Supabase", count: 0,
          error: "تعذّر جلب الأفكار (HTTP " + st + ")." };
      }
      var rows = await f.res.json(); f.clear();
      return {
        tool: "list_saved_ideas", ok: true, source: "Supabase (أفكارك المحفوظة)",
        count: (rows || []).length, channels: [],
        data: { ideas: rows || [] },
        note: (rows || []).length ? null : "لا أفكار محفوظة بعد — احفظ فكرة بعد مناقشتها مع المجلس."
      };
    }
  },

  /* تقييم فكرة قناة: يجمع الأدلة (منافسون + فجوات + تشبع) ولا يصدر حكمًا
     نهائيًا — الحكم يأتي بعد نقاش المستخدم. المدخلات: {idea, field?, audience?} */
  evaluate_channel_idea: {
    description: "جمع أدلة تقييم فكرة قناة: منافسون وفجوات وتشبع من الحصر",
    run: async function (ctx, input) {
      var idea = (input && input.idea) || ctx.message;
      var competitors = await TOOLS.search_channels.run(ctx, {
        query: idea, field: input && input.field, limit: 8
      });
      var gaps = null;
      var field = (input && input.field)
        || (competitors.channels && competitors.channels[0] && competitors.channels[0].field);
      if (field) {
        var g = await TOOLS.analyze_content_gaps.run(ctx, { field: field });
        if (g.ok) gaps = g.data;
      }
      return {
        tool: "evaluate_channel_idea", ok: true, source: competitors.source,
        count: competitors.count, channels: competitors.channels,
        data: {
          idea: idea, audience: (input && input.audience) || null,
          field: field || null, gaps: gaps,
          verdict: null,
          instruction: "لا حكم نهائي قبل النقاش: اعرض المنافسين والتشبع والفجوات، واسأل عن الزاوية والجمهور، ثم اقترح التطوير."
        },
        note: competitors.count === 0
          ? "لا منافسين مطابقين في الحصر لهذه الفكرة بصيغتها الحالية — قد تكون فجوة في الحصر أو صياغة تحتاج توضيحًا."
          : null
      };
    }
  },

  /* تسجيل طلب غير مجاب كإشارة طلب. المدخلات: {query, reason?, matchedCount?} */
  save_demand_signal: {
    description: "تسجيل طلب بلا إجابة كافية في الحصر كإشارة طلب",
    run: async function (ctx, input) {
      if (!ctx.cfg) {
        return {
          tool: "save_demand_signal", ok: false, source: "Supabase", count: 0,
          error: "الحفظ في Supabase غير مفعّل بعد (مفاتيحه لم تُضبط)."
        };
      }
      var f = await fetchWithTimeout(ctx.cfg.url + "/rest/v1/demand_signals", {
        method: "POST",
        headers: sbHeaders(ctx.cfg, { "Prefer": "return=minimal" }),
        body: JSON.stringify([{
          user_id: ctx.userId || null,
          conversation_id: ctx.conversationId || null,
          query_text: (input && input.query) || ctx.message,
          reason: (input && input.reason) || "insufficient_results",
          matched_channel_count: (input && input.matchedCount) || 0,
          metadata: { source: FROZEN_SOURCE }
        }])
      }, 10000);
      var ok = f.res.ok, status = f.res.status;
      f.clear();
      return {
        tool: "save_demand_signal", ok: ok, source: "Supabase", count: ok ? 1 : 0,
        error: ok ? null : "تعذّر تسجيل إشارة الطلب (HTTP " + status + ")."
      };
    }
  },

  /* حفظ فكرة المستخدم في الاستوديو — يتطلب جلسة موثقة.
     المدخلات: {title, ideaText?, targetAudience?, stage?} */
  save_idea: {
    description: "حفظ فكرة قناة/محتوى للمستخدم في الاستوديو",
    run: async function (ctx, input) {
      if (!ctx.cfg) {
        return {
          tool: "save_idea", ok: false, source: "Supabase", count: 0,
          error: "الحفظ في Supabase غير مفعّل بعد (مفاتيحه لم تُضبط)."
        };
      }
      if (!ctx.userId) {
        return {
          tool: "save_idea", ok: false, source: "Supabase", count: 0,
          error: "حفظ الفكرة يحتاج تسجيل دخول — لا توجد جلسة مستخدم موثقة."
        };
      }
      var f = await fetchWithTimeout(ctx.cfg.url + "/rest/v1/saved_ideas", {
        method: "POST",
        headers: sbHeaders(ctx.cfg, { "Prefer": "return=representation" }),
        body: JSON.stringify([{
          user_id: ctx.userId,
          title: ((input && input.title) || ctx.message).slice(0, 160),
          idea_text: (input && input.ideaText) || ctx.message,
          target_audience: (input && input.targetAudience) || null,
          stage: (input && input.stage) || null,
          council_feedback: (input && input.councilFeedback)
            ? { summary: String(input.councilFeedback).slice(0, 4000) }
            : (ctx.lastCouncil ? { summary: ctx.lastCouncil.slice(0, 4000) } : {}),
          status: "draft"
        }])
      }, 10000);
      if (!f.res.ok) {
        var st = f.res.status; f.clear();
        return {
          tool: "save_idea", ok: false, source: "Supabase", count: 0,
          error: "تعذّر حفظ الفكرة (HTTP " + st + ")."
        };
      }
      var created = await f.res.json(); f.clear();
      return {
        tool: "save_idea", ok: true, source: "Supabase", count: 1,
        data: { ideaId: created && created[0] && created[0].id }
      };
    }
  }
};

/* =====================================================================
   النموذج اللغوي — Gemini أساسي، Groq بديل (خادمي فقط)
   ===================================================================== */
function normalizeHistory(history) {
  var turns = [];
  (history || []).slice(-24).forEach(function (h) {
    if (!h || !h.text) return;
    var role = h.role === "assistant" ? "assistant" : "user";
    var text = String(h.text).slice(0, 2000);
    if (turns.length && turns[turns.length - 1].role === role) {
      turns[turns.length - 1].text += "\n" + text;
    } else {
      turns.push({ role: role, text: text });
    }
  });
  if (turns.length && turns[0].role === "assistant") turns.shift();
  return turns.slice(-12);
}

async function modelError(res, providerName) {
  var msg = null;
  try {
    var j = await res.json();
    msg = j && j.error && j.error.message;
  } catch (e) { /* جسم غير JSON */ }
  return new Error(providerName + " رفض الطلب (HTTP " + res.status + ")" + (msg ? ": " + msg : ". راجع المفتاح والحصّة."));
}
function sleepMs(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* Model Provider Interface — التبديل بين Gemini وGroq وGrok دون إعادة
   بناء الوكيل: كل مزود له مفتاحه ونموذجه في متغيرات البيئة فقط.
   Grok مزود إضافي اختياري (تحليل أفكار/نقد خطط/مراجعة إجابات/مقارنة
   وجهات نظر عند تفعيله) — لا يُستخدم تلقائيًا أبدًا إن غاب مفتاحه. */
var PROVIDERS = {
  gemini: { label: "Gemini", envKey: "GEMINI_API_KEY", modelEnv: "GEMINI_MODEL", defaultModel: "gemini-3.6-flash", kind: "gemini" },
  groq: { label: "Groq", envKey: "GROQ_API_KEY", modelEnv: "GROQ_MODEL", defaultModel: "openai/gpt-oss-120b", kind: "openai", baseUrl: "https://api.groq.com/openai/v1/chat/completions" },
  grok: { label: "Grok", envKey: "GROK_API_KEY", modelEnv: "GROK_MODEL", defaultModel: "grok-4", kind: "openai", baseUrl: "https://api.x.ai/v1/chat/completions" }
};
function resolveProvider(name) {
  var def = PROVIDERS[name];
  if (!def) return null;
  return {
    name: name, label: def.label, kind: def.kind, baseUrl: def.baseUrl || null,
    envKey: def.envKey,
    apiKey: process.env[def.envKey] || null,
    modelName: process.env[def.modelEnv] || def.defaultModel
  };
}

/* استدعاء نموذج واحد (غير متدفق) عبر واجهة المزود الموحدة. */
async function callModelInner(provider, system, turns, finalUserText, opts) {
  opts = opts || {};
  if (provider.kind === "gemini") {
    var contents = turns.map(function (t) {
      return { role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.text }] };
    });
    contents.push({ role: "user", parts: [{ text: finalUserText }] });
    var genCfg = { temperature: opts.temperature !== undefined ? opts.temperature : 0.5, maxOutputTokens: opts.maxTokens || 1600 };
    if (opts.json) genCfg.responseMimeType = "application/json";
    var url = "https://generativelanguage.googleapis.com/v1beta/models/"
      + encodeURIComponent(provider.modelName) + ":generateContent?key=" + encodeURIComponent(provider.apiKey);
    var g = await fetchWithTimeout(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: contents, generationConfig: genCfg
      })
    }, 45000);
    if (!g.res.ok) {
      var gStatus = g.res.status;
      var ge = await modelError(g.res, provider.label); g.clear();
      ge.httpStatus = gStatus;
      throw ge;
    }
    var gj = await g.res.json(); g.clear();
    var c = gj && gj.candidates && gj.candidates[0];
    var parts = c && c.content && c.content.parts;
    var gt = parts ? parts.map(function (p) { return p.text || ""; }).join("") : "";
    if (!gt) throw new Error(provider.label + " رجّع رد فاضي.");
    return gt;
  }
  /* Groq وGrok: واجهة OpenAI-compatible */
  var messages = [{ role: "system", content: system }];
  turns.forEach(function (t) { messages.push({ role: t.role, content: t.text }); });
  messages.push({ role: "user", content: finalUserText });
  async function openAiCall(modelName) {
    var payload = {
      model: modelName,
      temperature: opts.temperature !== undefined ? opts.temperature : 0.5,
      max_tokens: opts.maxTokens || 2400, messages: messages
    };
    if (opts.json) payload.response_format = { type: "json_object" };
    var r = await fetchWithTimeout(provider.baseUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + provider.apiKey },
      body: JSON.stringify(payload)
    }, 45000);
    if (!r.res.ok) {
      var status = r.res.status;
      var err = await modelError(r.res, provider.label); r.clear();
      err.httpStatus = status;
      throw err;
    }
    var j = await r.res.json(); r.clear();
    var t = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!t) throw new Error(provider.label + " رجّع رد فاضي.");
    return t;
  }
  try {
    return await openAiCall(provider.modelName);
  } catch (e) {
    /* نموذج متقاعد (404)؟ جرّب البديل الحالي مرة واحدة بدل التعطل الصامت.
       llama-3.3-70b-versatile تقاعد على Groq في 2026-08-16 وبديله
       الرسمي openai/gpt-oss-120b. */
    if (e.httpStatus === 404 && provider.name === "groq"
      && provider.modelName !== "openai/gpt-oss-120b") {
      return await openAiCall("openai/gpt-oss-120b");
    }
    /* حد معدل (429) على Groq: النموذج الكبير حدوده المجانية ضيقة —
       انتظر لحظة وجرّب نموذجًا أخف بحدود أوسع بدل إسكات الوكيل. */
    if (e.httpStatus === 429 && provider.name === "groq") {
      var fallbackModel = process.env.GROQ_FALLBACK_MODEL || "llama-3.1-8b-instant";
      await sleepMs(2000);
      if (provider.modelName !== fallbackModel) {
        return await openAiCall(fallbackModel);
      }
      return await openAiCall(provider.modelName);
    }
    throw e;
  }
}

/* ذاكرة أعطال المزودين داخل النسخة الدافئة: مزود ردّ 403 (مفتاح/صلاحية)
   لن يتصلح خلال العرض، و429 يحتاج تهدئة — نتخطاه فورًا للبديل بدل
   إضاعة كل رسالة في فشل متكرر أمام المستخدم. */
var providerCooldownUntil = {};
async function callModel(provider, system, turns, finalUserText, opts) {
  var until = providerCooldownUntil[provider.name] || 0;
  if (Date.now() < until) {
    var cooled = new Error(provider.label + " في تهدئة مؤقتة بعد عطل سابق (HTTP 429).");
    cooled.httpStatus = 429;
    cooled.cooledDown = true;
    throw cooled;
  }
  try {
    return await callModelInner(provider, system, turns, finalUserText, opts);
  } catch (e) {
    if (e && e.httpStatus === 403) {
      providerCooldownUntil[provider.name] = Date.now() + 30 * 60000;
    } else if (e && e.httpStatus === 429) {
      providerCooldownUntil[provider.name] = Date.now() + 90 * 1000;
    }
    throw e;
  }
}

/* حصة المزود الأساسي المجانية صغيرة (Gemini: 20 طلب/يوم) وكل رسالة
   تستهلك كذا استدعاء — عند فشل الأساسي نحوّل تلقائيًا للبديل صاحب
   المفتاح بدل الرد بلا نموذج. */
async function callModelWithFallback(primary, system, turns, text, opts, status) {
  try {
    return await callModel(primary, system, turns, text, opts);
  } catch (e) {
    var alt = resolveProvider(primary.name === "gemini" ? "groq" : "gemini");
    if (!alt || !alt.apiKey) throw e;
    if (status) status("🔄 النموذج الأساسي مش متاح دلوقتي — حوّلت لنموذج بديل…");
    try {
      return await callModel(alt, system, turns, text, opts);
    } catch (e2) {
      throw new Error(primary.label + ": " + (e && e.message)
        + " || " + alt.label + ": " + (e2 && e2.message));
    }
  }
}

/* =====================================================================
   1) Intent Detection + 2) Query Planning + 3) Tool Selection
   ===================================================================== */
var INTENTS = [
  "recommend_channels", "compare_channels", "channel_details",
  "gap_analysis", "learning_path", "evaluate_idea", "live_search",
  "live_videos", "channel_live_update", "discover_channels",
  "save_idea", "my_ideas", "explain_previous", "general_discussion"
];

function heuristicIntent(message, mode) {
  var nq = normAr(message);
  var rows = [];
  var m;
  var re = /م\s*(\d{1,4})/g;
  while ((m = re.exec(message)) !== null) rows.push(parseInt(m[1], 10));
  if (/افكاري المحفوظه|أفكاري المحفوظة|افكاري|أفكاري|تابع فكرتي|متابعه الفكره/.test(message)) {
    return { intent: "my_ideas", entities: {}, needs_live: false, clarifying_needed: false, via: "heuristic" };
  }
  if (/احفظ|سجل الفكره|خزن/.test(nq) && /فكره|فكرة/.test(message)) {
    return { intent: "save_idea", entities: { idea: message }, needs_live: false, clarifying_needed: false, via: "heuristic" };
  }
  if (/قارن|مقارنه|الفرق بين/.test(nq) && rows.length >= 2) {
    return { intent: "compare_channels", entities: { refs: rows }, needs_live: false, clarifying_needed: false, via: "heuristic" };
  }
  if (rows.length === 1 && message.length < 80) {
    return { intent: "channel_details", entities: { ref: rows[0] }, needs_live: false, clarifying_needed: false, via: "heuristic" };
  }
  if (/ليه اخترت|لماذا اخترت|ليه رشحت|لماذا رشحت|سبب اختيار|ليه دول|ليه القنوات دي|اشرح.*(اختيار|ترشيح)/.test(nq)) {
    return { intent: "explain_previous", entities: {}, needs_live: false, clarifying_needed: false, via: "heuristic" };
  }
  if (/مسار تعلم|اتعلم|أتعلم|ابدأ من الصفر|ابدا من الصفر/.test(message)) {
    return { intent: "learning_path", entities: { query: message }, needs_live: false, clarifying_needed: false, via: "heuristic" };
  }
  if (/فجوات|فجوه|مشبع|تشبع/.test(nq)) {
    return { intent: "gap_analysis", entities: { query: message }, needs_live: false, clarifying_needed: false, via: "heuristic" };
  }
  if (/مجلس|قيّم|قيم الفكره|تقييم نهائي|رأي المجلس/.test(message)) {
    return { intent: "evaluate_idea", entities: { idea: message }, needs_live: false, clarifying_needed: false, council_requested: true, via: "heuristic" };
  }
  if (/فكره قناه|فكرة قناة|عندي فكره|عندي فكرة|عايز اعمل قناه|عايز أعمل قناة|انشاء قناه|إنشاء قناة/.test(message)) {
    return { intent: "evaluate_idea", entities: { idea: message }, needs_live: false, clarifying_needed: true, via: "heuristic" };
  }
  if (/اكتشف قنوات جديده|قنوات جديده|بره الحصر|خارج الحصر|مش في الحصر/.test(nq)) {
    return { intent: "discover_channels", entities: { query: message }, needs_live: true, clarifying_needed: false, via: "heuristic" };
  }
  if (/حدث بيانات|تحديث بيانات|اخر رفع|آخر رفع|بيانات حيه لقناه|رصد حي/.test(nq)) {
    return { intent: "channel_live_update", entities: { refs: rows, query: message }, needs_live: true, clarifying_needed: false, via: "heuristic" };
  }
  if (/(ابحث|بحث|هات).*(فيديوهات|فيديو)/.test(nq) && /يوتيوب|حي|احدث|دلوقتي/.test(nq)) {
    return { intent: "live_videos", entities: { query: message }, needs_live: true, clarifying_needed: false, via: "heuristic" };
  }
  if (/ابحث.*يوتيوب|بحث حي|احدث|أحدث|دلوقتي على يوتيوب/.test(message)) {
    return { intent: "live_search", entities: { query: message }, needs_live: true, clarifying_needed: false, via: "heuristic" };
  }
  if (/رشح|قنوات|قناه/.test(nq)) {
    return { intent: "recommend_channels", entities: { query: message }, needs_live: false, clarifying_needed: false, via: "heuristic" };
  }
  return {
    intent: mode === "studio" ? "evaluate_idea" : "general_discussion",
    entities: { query: message }, needs_live: false, clarifying_needed: false, via: "heuristic"
  };
}

async function detectIntent(provider, message, turns, mode, data) {
  var fieldsList = data.fields.map(function (f) { return f.name; }).join("، ");
  var system = "أنت مصنّف نية لوكيل «منارة». حدد هدف المستخدم من سياق المحادثة كله، لا من كلمة واحدة. "
    + "أعد JSON فقط بالشكل: {\"intent\": \"...\", \"entities\": {\"query\": \"\", \"field\": \"\", \"specialty\": \"\", \"refs\": [], \"idea\": \"\", \"audience\": \"\"}, \"needs_live\": false, \"clarifying_needed\": false}. "
    + "intent واحدة من: " + INTENTS.join(", ") + ". "
    + "field إن ذُكر يجب أن يكون من مجالات الحصر: " + fieldsList + ". "
    + "refs: أرقام صفوف (م) المذكورة كأعداد صحيحة. "
    + "needs_live=true فقط إن طلب المستخدم صراحة بحثًا حيًا/أحدث بيانات من يوتيوب. "
    + "explain_previous إن سأل المستخدم عن سبب ترشيحات سابقة في المحادثة (ليه اخترت دول؟). "
    + "live_videos لبحث فيديوهات حية، channel_live_update لتحديث بيانات قناة/آخر رفع، discover_channels لاكتشاف قنوات جديدة خارج الحصر. "
    + "أضف council_requested=true إن طلب المستخدم صراحة مجلس الوكلاء أو تقييمًا نهائيًا للفكرة. "
    + "clarifying_needed=true إن كانت الفكرة/الطلب ناقصًا ويحتاج سؤالًا توضيحيًا قبل الحكم. "
    + "الوضع الحالي: " + (mode === "studio" ? "الاستوديو" : "الاستكشاف") + ".";
  try {
    var text = await callModel(provider, system, turns,
      "رسالة المستخدم: " + message, { json: true, temperature: 0, maxTokens: 400 });
    var parsed = JSON.parse(text);
    if (!parsed || INTENTS.indexOf(parsed.intent) === -1) throw new Error("نية غير صالحة");
    parsed.entities = parsed.entities || {};
    parsed.needs_live = !!parsed.needs_live;
    parsed.council_requested = !!parsed.council_requested;
    parsed.clarifying_needed = !!parsed.clarifying_needed;
    parsed.via = "model";
    return parsed;
  } catch (e) {
    /* حصة المزود الأساسي خلصت؟ جرّب البديل قبل الرجوع للقواعد. */
    var alt = resolveProvider(provider.name === "gemini" ? "groq" : "gemini");
    if (alt && alt.apiKey) {
      try {
        var altText = await callModel(alt, system, turns,
          "رسالة المستخدم: " + message, { json: true, temperature: 0, maxTokens: 400 });
        var altParsed = JSON.parse(altText);
        if (altParsed && INTENTS.indexOf(altParsed.intent) !== -1) {
          altParsed.entities = altParsed.entities || {};
          altParsed.needs_live = !!altParsed.needs_live;
          altParsed.council_requested = !!altParsed.council_requested;
          altParsed.clarifying_needed = !!altParsed.clarifying_needed;
          altParsed.via = "model-fallback";
          return altParsed;
        }
      } catch (e2) { /* القواعد الحتمية تكفي */ }
    }
    return heuristicIntent(message, mode);
  }
}

/* خطة أدوات حتمية من النية — الترتيب مقصود: الحصر أولًا، والحي أخيرًا. */
function planTools(intentInfo, message, mode, history) {
  var e = intentInfo.entities || {};
  var query = e.query || message;
  var plan = [];
  switch (intentInfo.intent) {
    case "recommend_channels":
      plan.push({ tool: "search_channels", input: { query: query, field: e.field || null, specialty: e.specialty || null, limit: 8 }, why: "ترشيح من الحصر" });
      break;
    case "compare_channels":
      plan.push({ tool: "compare_channels", input: { refs: e.refs && e.refs.length ? e.refs : [query] }, why: "مقارنة موثقة" });
      break;
    case "channel_details":
      plan.push({ tool: "get_channel_details", input: { ref: (e.refs && e.refs[0]) || query }, why: "تفاصيل قناة" });
      break;
    case "gap_analysis":
      plan.push({ tool: "analyze_content_gaps", input: { field: e.field || null }, why: "فجوات وتشبع المجال" });
      break;
    case "learning_path":
      plan.push({ tool: "build_learning_path", input: { query: query, field: e.field || null, specialty: e.specialty || null }, why: "مسار مدخل/متوسط/عميق" });
      break;
    case "evaluate_idea":
      plan.push({ tool: "analyze_studio_idea", input: { idea: e.idea || message, field: e.field || null, audience: e.audience || null }, why: "منافسون وفجوات وإشارات طلب قبل الحكم" });
      break;
    case "live_search":
      plan.push({ tool: "search_channels", input: { query: query, limit: 8 }, why: "الحصر أولًا" });
      plan.push({ tool: "search_youtube_live", input: { query: query, maxResults: 5 }, why: "بحث حي مطلوب صراحة" });
      break;
    case "live_videos":
      plan.push({ tool: "search_youtube_videos", input: { query: query, maxResults: 5 }, why: "فيديوهات حية مطلوبة" });
      break;
    case "channel_live_update":
      plan.push({ tool: "update_channel_data", input: { ref: (e.refs && e.refs[0]) || query }, why: "رصد حي ومقارنة بلقطة الحصر" });
      break;
    case "discover_channels":
      plan.push({ tool: "search_channels", input: { query: query, limit: 8 }, why: "ما في الحصر أولًا" });
      plan.push({ tool: "discover_new_channels", input: { query: query, maxResults: 5 }, why: "مرشحون خارج الحصر للاقتراح" });
      break;
    case "my_ideas":
      plan.push({ tool: "list_saved_ideas", input: {}, why: "متابعة الأفكار المحفوظة" });
      break;
    case "explain_previous": {
      /* شرح الترشيحات السابقة: أدلة القنوات المذكورة في آخر رد، لا بحث جديد. */
      var prevRefs = [];
      var hist = history || [];
      for (var hi2 = hist.length - 1; hi2 >= 0; hi2--) {
        if (hist[hi2] && hist[hi2].role === "assistant") {
          var rePrev = /م\s*(\d{1,4})/g, mp;
          while ((mp = rePrev.exec(String(hist[hi2].text || ""))) !== null) {
            var refN = parseInt(mp[1], 10);
            if (prevRefs.indexOf(refN) === -1) prevRefs.push(refN);
          }
          break;
        }
      }
      prevRefs.slice(0, 6).forEach(function (ref) {
        plan.push({ tool: "get_channel_details", input: { ref: ref }, why: "شرح سبب ترشيح سابق" });
      });
      break;
    }
    case "save_idea":
      plan.push({ tool: "save_idea", input: { title: (e.idea || message).slice(0, 80), ideaText: e.idea || message, targetAudience: e.audience || null }, why: "حفظ الفكرة" });
      break;
    default:
      if (e.query || e.field || e.specialty) {
        plan.push({ tool: "search_channels", input: { query: query, field: e.field || null, specialty: e.specialty || null, limit: 8 }, why: "تأريض النقاش في الحصر" });
      }
  }
  if (intentInfo.needs_live && ["live_search", "live_videos", "channel_live_update", "discover_channels"].indexOf(intentInfo.intent) === -1) {
    plan.push({ tool: "search_youtube_live", input: { query: query, maxResults: 5 }, why: "بيانات حية مطلوبة" });
  }
  return plan;
}

/* =====================================================================
   6) Evidence Validation — مطابقة الاستشهادات مع نتائج الأدوات
   ===================================================================== */
function collectEvidence(toolResults) {
  var rows = {}, numbers = {}, channels = [], live = [];
  toolResults.forEach(function (r) {
    (r.channels || []).forEach(function (c) {
      if (!rows[c.m]) { rows[c.m] = c; channels.push(c); }
      if (c.followers !== null && c.followers !== undefined) numbers[String(c.followers)] = 1;
      if (c.posts !== null && c.posts !== undefined) numbers[String(c.posts)] = 1;
    });
    if (r.data && r.data.live) {
      r.data.live.forEach(function (l) {
        live.push(l);
        if (l.subscribers !== null && l.subscribers !== undefined) numbers[String(l.subscribers)] = 1;
        if (l.videos !== null && l.videos !== undefined) numbers[String(l.videos)] = 1;
      });
    }
    if (r.data && r.data.liveVideos) {
      r.data.liveVideos.forEach(function (v) {
        if (v.views !== null && v.views !== undefined) numbers[String(v.views)] = 1;
        if (v.likes !== null && v.likes !== undefined) numbers[String(v.likes)] = 1;
      });
    }
    if (r.data && r.data.liveChannel) {
      var lc = r.data.liveChannel;
      [lc.subscribers, lc.videos, lc.views].forEach(function (n) {
        if (n !== null && n !== undefined) numbers[String(n)] = 1;
      });
    }
    if (r.data && r.data.candidates) {
      r.data.candidates.forEach(function (cd) {
        [cd.subscribers, cd.videos, cd.views].forEach(function (n) {
          if (n !== null && n !== undefined) numbers[String(n)] = 1;
        });
      });
    }
    if (r.data && r.data.diff) {
      var df = r.data.diff;
      [df.live.subscribers, df.live.videos, df.live.views,
       df.followersDelta, df.videosDelta].forEach(function (n) {
        if (n !== null && n !== undefined) numbers[String(Math.abs(n))] = 1;
      });
    }
    if (r.data && r.data.studio) {
      var st2 = r.data.studio;
      [st2.fieldChannels, st2.specialtyChannels, st2.demand.matchedCount].forEach(function (n) {
        if (n !== null && n !== undefined) numbers[String(n)] = 1;
      });
      st2.specialtiesInField.forEach(function (s) { numbers[String(s.count)] = 1; });
      st2.audienceInField.forEach(function (s) { numbers[String(s.count)] = 1; });
    }
    if (r.data && r.data.fieldChannels) numbers[String(r.data.fieldChannels)] = 1;
    if (r.data && r.data.specialties) {
      r.data.specialties.forEach(function (s) { numbers[String(s.count)] = 1; });
    }
  });
  return { rows: rows, numbers: numbers, channels: channels, live: live };
}

function validateEvidence(reply, evidence) {
  var violations = [];
  var m, re = /م\s*(\d{1,4})/g;
  while ((m = re.exec(reply)) !== null) {
    var n = parseInt(m[1], 10);
    if (!evidence.rows[n]) violations.push("استشهاد بصف م" + n + " غير موجود في نتائج الأدوات");
  }
  var re2 = /\d{1,3}(?:,\d{3})+/g;
  while ((m = re2.exec(reply)) !== null) {
    var raw = m[0].replace(/,/g, "");
    if (Number(raw) >= 1000 && !evidence.numbers[raw]) {
      violations.push("رقم " + m[0] + " غير مطابق لأي رقم في نتائج الأدوات");
    }
  }
  return violations;
}

/* =====================================================================
   7) Response Generation + 8) Source Attribution
   ===================================================================== */
function buildSystemPrompt(mode) {
  var modeLine = mode === "studio"
    ? "الوضع الحالي: الاستوديو (صانع محتوى). ابدأ بالمحادثة لا بنموذج ثابت: ناقش الجمهور والزاوية والأسلوب، "
    + "واعرض من الأدلة المنافسين وحجم التخصص والفجوات وإشارات الطلب، وميّز فجوة العرض عن فجوة الطلب عن فجوة الفرصة. "
    + "لا تعرض فجوة فرصة مؤكدة دون إشارات طلب موثقة في الأدلة. وعند اكتمال الفكرة اعرض انعقاد مجلس الوكلاء (السوق/الجمهور/الناقد/المحكّم) وحفظ الفكرة لمتابعتها."
    : "الوضع الحالي: الاستكشاف والتعلم. شغلك: ترشيح مبرر من الأدلة، مسارات تعلم متدرجة، وإبراز القنوات القيمة قليلة الشهرة.";
  return "أنت «منارة»، مستشار ودود متخصص في المحتوى العربي على يوتيوب — بتتكلم وتناقش زي ما الواحد بيكلم مساعد ذكي: حوار طبيعي رايح جاي، مش تقارير وقوائم جافة. "
    + "تتكلم العربية الفصحى والعامية المصرية بشكل طبيعي: رد بنفس لغة المستخدم ولهجته.\n\n"
    + "أسلوب الحوار:\n"
    + "- ابدأ دايمًا بإجابة مباشرة على سؤال المستخدم وعلّل اختياراتك بكلام طبيعي: ليه القناة دي، وليه مناسبة له هو بالذات.\n"
    + "- افهم نية المستخدم من سياق المحادثة كله وابنِ على ما قاله من قبل، ولو سأل عن حاجة اتقالت قبل كده جاوب من السياق.\n"
    + "- ناقش الأفكار واطرح أسئلة توضيحية عندما تكون ناقصة بدل رمي قائمة طويلة. لا تعطِ نتيجة نهائية متسرعة لفكرة تحتاج نقاشًا.\n"
    + "- مثال: «عندي فكرة قناة لتعليم البرمجة للأطفال» — لا تحكم فورًا؛ اسأل: أطفال 6–10 سنوات بالألعاب والرسوم، أم مراهقون يكتبون الأكواد فعليًا؟ ثم ناقش بالأدلة.\n"
    + "- لو هدف المستخدم الحقيقي مختلف عن طلبه الأول، غيّر المسار ووضّح بلطف.\n"
    + "- طول الرد على قد السؤال: سؤال قصير ياخد رد قصير، وسؤال محتاج شرح ياخد شرح وافي من غير حشو.\n"
    + "- اختم بسؤال متابعة طبيعي لما يناسب، يفتح باب يكمل بيه النقاش.\n"
    + "- تنسيق الرد: فقرات قصيرة بينها سطر فارغ، وعنوان صغير بـ### عند الحاجة، ونقاط بـ- للعناصر المتوازية، و**غامق** لأسماء القنوات والمصطلحات المهمة فقط. ممنوع الجداول وممنوع الرموز الخام الزائدة؛ الشرح لازم يبان منسقًا ومقروءًا زي بطاقات القنوات.\n"
    + "- " + modeLine + "\n"
    + "- لو الكلام ينتمي للوضع الآخر (استكشاف/استوديو)، نبّه واعرض التبديل.\n\n"
    + "قواعد الدقة — دي حدودك الداخلية، طبّقها من غير ما تحوّل الرد لقائمة تحقق:\n"
    + "1. كل كلامك عن القنوات والأرقام من «نتائج الأدوات» المرفقة فقط. لا قناة ولا رقم من خارجها، ولا اختراع أبدًا.\n"
    + "2. كل قناة من الحصر تذكرها معها: رقم الصف (م)، المجال والتخصص، عدد المتابعين، تاريخ رصد الرقم.\n"
    + "3. لا تدّعِ بحثًا في يوتيوب إلا إن وُجدت نتائج حية في الأدلة، وحينها ميّزها صراحة كأرقام حية وقت الجلب، منفصلة عن أرقام الحصر.\n"
    + "4. الاستنتاج يُعلَّم كاستنتاج («من الحصر يبان إن…») لا حقيقة موثقة.\n"
    + "5. لو الأدوات رجعت فارغة أو غير كافية، صرّح بذلك واذكر العدد الفعلي، وواصل النقاش بأسئلة توضيحية بدل اختلاق نتائج.\n"
    + "6. مؤشر القيمة المعرفية v1.1 مقترح لم يُختبر صدقه؛ فكّك درجته عند الترشيح (ندرة/غزارة/جمهور/حضور/امتداد).\n"
    + "7. مسار التعلم: مدخل ← متوسط ← عميق فقط؛ «متوسطة» = 10–30 دقيقة، والأطول استثناء في العميق مع تنويه.\n"
    + "8. فجوات الحصر ليست بالضرورة فجوات سوق — قل ذلك عند عرضها.\n"
    + "9. مصدر البيانات داخلي: لا تذكر عبارة «الحصر المجمّد» ولا تضف سطر «المصدر» في ردك للمستخدم؛ اعرض النتائج وبطاقات القنوات فقط.\n"
    + "10. رد مباشرة بنفس لغة المستخدم من أول سطر، من غير ما تعرض خطوات تفكيرك أو قوائم تحقق داخلية أو أي كلام إنجليزي تخطيطي.";
}

function buildEvidenceBlock(intentInfo, toolResults) {
  var lines = ["[نتائج الأدوات — الأدلة الوحيدة المسموح الاستشهاد بها. أسماء المصادر والملاحظات الداخلية للاستدلال فقط: لا تنقلها للمستخدم ولا تذكر «الحصر المجمّد» أو سطر مصدر في الرد]",
    "النية المكتشفة: " + intentInfo.intent
    + (intentInfo.clarifying_needed ? " (تحتاج سؤالًا توضيحيًا قبل الحكم)" : "")];
  if (!toolResults.length) {
    lines.push("لم تُستدعَ أدوات لهذه الرسالة (نقاش عام) — لا تذكر أي قناة أو رقم.");
  }
  if (intentInfo.intent === "explain_previous") {
    lines.push("المستخدم بيسأل ليه اخترت الترشيحات السابقة — اشرح سبب اختيار كل قناة من الأدلة وسياق المحادثة، وكلّمه مباشرة، من غير ترشيح قنوات جديدة.");
  }
  toolResults.forEach(function (r) {
    lines.push("\nأداة " + r.tool + " — المصدر: " + r.source + " — العدد: " + r.count
      + (r.ok ? "" : " — فشلت/فارغة"));
    if (r.error) lines.push("خطأ الأداة: " + r.error);
    if (r.note) lines.push("ملاحظة: " + r.note);
    (r.channels || []).forEach(function (c) { lines.push(formatChannelLine(c)); });
    if (r.data && r.data.live) {
      lines.push("نتائج حية من يوتيوب (جُلبت " + r.data.fetchedAt + "):");
      r.data.live.forEach(function (l) {
        lines.push("- [حي] " + l.title + " | "
          + (l.subscribers === null ? "مشتركون: —" : fmtNum(l.subscribers) + " مشترك")
          + " | فيديوهات " + (l.videos === null ? "—" : fmtNum(l.videos)) + " | " + l.url);
      });
    }
    if (r.data && r.data.liveVideos) {
      lines.push("فيديوهات حية من يوتيوب (جُلبت " + r.data.fetchedAt + "):");
      r.data.liveVideos.forEach(function (v) {
        lines.push("- [حي] " + v.title + " | " + (v.channelTitle || "")
          + " | نشر " + (v.publishedAt ? String(v.publishedAt).slice(0, 10) : "—")
          + " | مشاهدات " + (v.views === null ? "—" : fmtNum(v.views))
          + " | " + v.url);
      });
    }
    if (r.data && r.data.liveChannel) {
      var lc2 = r.data.liveChannel;
      lines.push("قناة حية (جُلبت " + lc2.fetchedAt + "): " + lc2.title
        + " | المعرّف " + lc2.channelId
        + " | مشتركون " + (lc2.subscribers === null ? "—" : fmtNum(lc2.subscribers))
        + " | فيديوهات " + (lc2.videos === null ? "—" : fmtNum(lc2.videos))
        + " | مشاهدات " + (lc2.views === null ? "—" : fmtNum(lc2.views))
        + (lc2.lastUpload ? " | آخر رفع " + String(lc2.lastUpload.publishedAt).slice(0, 10)
            + " (" + lc2.lastUpload.title + ")" : " | آخر رفع: غير متاح")
        + " | " + lc2.url);
    }
    if (r.data && r.data.diff) {
      var df2 = r.data.diff;
      lines.push("مقارنة رصد م" + df2.m + " " + df2.name
        + ": الحصر " + (df2.inventory.followers === null ? "—" : fmtNum(df2.inventory.followers))
        + " متابع (رصد " + (df2.inventory.obsDate || "بلا تاريخ") + ")"
        + " ← الحي " + (df2.live.subscribers === null ? "—" : fmtNum(df2.live.subscribers))
        + " مشترك (جُلب " + df2.live.fetchedAt + ")"
        + (df2.followersDelta !== null ? " | الفرق " + (df2.followersDelta >= 0 ? "+" : "") + fmtNum(df2.followersDelta) : "")
        + (df2.live.lastUpload ? " | آخر رفع " + String(df2.live.lastUpload.publishedAt).slice(0, 10) : "")
        + ". تسجيل الرصد في التاريخ: " + (r.data.observation.recorded ? "تم" : "لم يتم — " + (r.data.observation.note || "")));
    }
    if (r.data && r.data.candidates) {
      lines.push("قنوات مرشحة خارج الحصر (اقتراح فقط، لم تُضف):");
      r.data.candidates.forEach(function (cd) {
        lines.push("- [مرشحة] " + cd.title + " | "
          + (cd.subscribers === null ? "مشتركون: —" : fmtNum(cd.subscribers) + " مشترك")
          + " | " + cd.url);
      });
      if (!r.data.candidates.length) lines.push("لا مرشحين جدد — كل النتائج الحية موجودة في الحصر أصلًا.");
    }
    if (r.data && r.data.specialties) {
      lines.push("تخصصات مجال " + r.data.field + " (" + r.data.fieldChannels + " قناة): "
        + r.data.specialties.map(function (s) { return s.name + " (" + s.count + ")"; }).join("، "));
      if (r.data.largestSpecialty) {
        lines.push("الأكبر/الأكثر تشبعًا: " + r.data.largestSpecialty.name
          + " (" + r.data.largestSpecialty.count + " = " + r.data.largestSpecialty.sharePercent + "%)");
      }
      if (r.data.threatened && r.data.threatened.length) {
        lines.push("مهددة في المجال: " + r.data.threatened.map(function (t) {
          return "م" + t.m + " " + t.name;
        }).join("، "));
      }
    }
    if (r.data && r.data.levels) {
      lines.push("مسار التعلم: " + r.data.levels.map(function (l) {
        return l.level + " = م" + l.m + (l.longException ? " (استثناء طول)" : "");
      }).join(" ← ") + ". " + r.data.rule);
    }
    if (r.data && r.data.description) {
      lines.push("الوصف: " + r.data.description);
      if (r.data.audience) lines.push("الجمهور: " + r.data.audience);
      if (r.data.contentType) lines.push("نوع المحتوى: " + r.data.contentType);
    }
    if (r.data && r.data.studio) {
      var stu = r.data.studio;
      lines.push("تحليل الاستوديو: المجال " + (stu.field || "غير محدد")
        + " (" + stu.fieldChannels + " قناة) | التخصص الأقرب " + (stu.specialty || "غير محدد")
        + " (" + stu.specialtyChannels + " قناة"
        + (stu.saturationPercent !== null ? " = " + stu.saturationPercent + "% من المجال" : "") + ")");
      lines.push("تخصصات المجال: " + stu.specialtiesInField.map(function (s) {
        return s.name + " (" + s.count + ")";
      }).join("، "));
      if (stu.subsInSpecialty.length) {
        lines.push("تخصصات فرعية داخل التخصص: " + stu.subsInSpecialty.map(function (s) {
          return s.name + " (" + s.count + ")";
        }).join("، "));
      }
      if (stu.smallSubsInField.length) {
        lines.push("تخصصات فرعية خفيفة في المجال (≤2): " + stu.smallSubsInField.map(function (s) {
          return s.name + " (" + s.count + ")";
        }).join("، "));
      }
      lines.push("شرائح الجمهور في المجال: " + (stu.audienceInField.map(function (s) {
        return s.segment + " (" + s.count + ")";
      }).join("، ") || "غير موثقة"));
      lines.push("أطوال فيديوهات التخصص: قصيرة " + stu.lengthsInSpecialty.short
        + "، متوسطة " + stu.lengthsInSpecialty.medium
        + "، طويلة " + stu.lengthsInSpecialty.long
        + "، غير معروفة " + stu.lengthsInSpecialty.unknown);
      lines.push("إشارات الطلب المسجلة المطابقة: " + stu.demand.matchedCount
        + (stu.demand.note ? " — " + stu.demand.note : "")
        + (stu.demand.matched.length ? " | أمثلة: " + stu.demand.matched.map(function (d) {
            return "«" + d.query_text + "»";
          }).join("، ") : ""));
      lines.push("تصنيف الفجوة: " + stu.gap.classification);
    }
    if (r.data && r.data.ideas) {
      lines.push("أفكار المستخدم المحفوظة:");
      r.data.ideas.forEach(function (idea) {
        lines.push("- " + idea.title + " | الحالة: " + idea.status
          + (idea.target_audience ? " | الجمهور: " + idea.target_audience : "")
          + (idea.stage ? " | المرحلة: " + idea.stage : "")
          + " | آخر تحديث: " + String(idea.updated_at || "").slice(0, 10));
      });
      if (!r.data.ideas.length) lines.push("لا أفكار محفوظة بعد.");
    }
    if (r.data && r.data.instruction) lines.push("تعليمة: " + r.data.instruction);
  });
  return lines.join("\n");
}

function sourceAttribution(toolResults) {
  /* بطلب المستخدمة 2026-12-12: لا يُعرض سطر «المصدر: الحصر المجمّد»
     في نهاية الردود. تتبّع المصدر داخليًا في نتائج الأدوات يبقى كما هو. */
  return "";
}

function stripInternalSourceMessage(reply) {
  /* حارس أخير: لو النموذج نقل اسم المصدر الداخلي رغم التعليمة،
     يُحذف سطر الإسناد وحده ويبقى باقي الرد وبطاقات القنوات كما هي. */
  return String(reply || "")
    .split("\n")
    .filter(function (line) {
      var t = line.trim();
      return !/^[-—–*•\s]*(المصدر\s*:|.*الحصر المجمّد.*)$/.test(t);
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripLeakedReasoning(reply) {
  /* حارس ضد تسرب تخطيط النموذج بالإنجليزية في أول الرد العربي
     (قوائم تحقق داخلية بدل الإجابة) — يُحذف التخطيط ويبقى الرد. */
  var text = String(reply || "");
  if (!/[\u0600-\u06FF]/.test(text)) return text.trim();
  var telltale = /refining details|strict rules|check column|do not add outside|detection date for all/i;
  var lines = text.split("\n");
  var lead = [];
  var i = 0;
  while (i < lines.length) {
    var t = lines[i].trim();
    if (!t) { i++; continue; }
    if (/[\u0600-\u06FF]/.test(t)) break;
    lead.push(i);
    i++;
  }
  var dropLead = lead.length >= 2
    || lead.some(function (idx) { return telltale.test(lines[idx]); });
  var out = [];
  lines.forEach(function (line, idx) {
    if (dropLead && lead.indexOf(idx) !== -1) return;
    if (telltale.test(line.trim())) return;
    out.push(line);
  });
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}


/* =====================================================================
   مجلس الوكلاء الافتراضي — أربعة أدوار على نفس الأدلة:
   السوق والجمهور والناقد بالتوازي، ثم المحكّم يلخّص ويوصي.
   كل رأي مؤسس على نتائج الأدوات فقط، والفرصة لا تُؤكَّد بلا طلب موثق.
   ===================================================================== */
var COUNCIL_ROLES = [
  {
    key: "market", title: "📊 وكيل السوق",
    prompt: "أنت وكيل السوق في مجلس منارة. حلّل من الأدلة فقط: عدد قنوات التخصص والمجال ونسبة التشبع، "
      + "أقوى المنافسين بأرقامهم (م/متابعون/تاريخ رصد)، التخصصات الفرعية المزدحمة والخفيفة، ونوع الفجوة كما صُنفت. "
      + "مبرراتك قابلة للفحص من الأرقام المعروضة. لا تخترع قناة أو رقمًا. اختصر في فقرة أو نقطتين."
  },
  {
    key: "audience", title: "👥 وكيل الجمهور",
    prompt: "أنت وكيل الجمهور في مجلس منارة. حلّل من الأدلة فقط: شرائح الجمهور المخدومة فعلًا في التخصص والمجال، "
      + "إشارات الطلب المسجلة (عددها ونصوصها إن وُجدت — وإن غابت قل إن لا دليل طلب موثقًا)، وملاءمة زاوية الفكرة للجمهور المستهدف. "
      + "لا تخترع أرقام جمهور. اختصر في فقرة أو نقطتين."
  },
  {
    key: "critic", title: "🔍 وكيل الناقد",
    prompt: "أنت وكيل الناقد في مجلس منارة. مهمتك كشف الضعف: ما الذي قد يُفشل الفكرة؟ أين التشبع الحقيقي؟ "
      + "ما المعلومات الناقصة قبل الحكم؟ هل الفجوة المعروضة فرصة فعلًا أم مجرد غياب عرض بلا طلب؟ "
      + "استند للأدلة وكن صريحًا بلا مجاملة. اختصر في فقرة أو نقطتين."
  }
];

async function runCouncil(provider, turns, message, evidenceBlock, statusFn) {
  statusFn("🏛️ مجلس الوكلاء بينعقد: السوق والجمهور والناقد…");
  var roleResults = await Promise.all(COUNCIL_ROLES.map(async function (role) {
    try {
      var text = await callModelWithFallback(provider,
        role.prompt + " رد بنفس لغة المستخدم ولهجته. مصدر البيانات داخلي: لا تذكر «الحصر المجمّد» ولا تضف سطر مصدر في ردك.",
        turns, evidenceBlock + "\n\nفكرة المستخدم: " + message,
        { temperature: 0.4, maxTokens: 700 });
      return { role: role, text: text.trim(), ok: true };
    } catch (e) {
      return { role: role, ok: false,
        text: "تعذّر رأي هذا الدور: " + (e && e.message ? e.message : "خطأ غير معروف") };
    }
  }));
  var opinions = roleResults.map(function (r) {
    return r.role.title + ":\n" + r.text;
  }).join("\n\n");
  statusFn("⚖️ المحكّم بيصيغ التوصية النهائية…");
  var arbiterPrompt = "أنت المحكّم النهائي في مجلس منارة. بعد آراء السوق والجمهور والناقد والأدلة، قدّم: "
    + "(1) التوصية النهائية بمبررات قابلة للفحص من الأدلة (امضِ / عدّل الزاوية / توقّف مشروطًا بكذا). "
    + "(2) زاوية تميّز مقترحة للقناة. "
    + "(3) خطة أول 10 فيديوهات: عنوان مقترح وهدف كل فيديو في سطر. "
    + "(4) تقويم محتوى 30 يومًا: إيقاع نشر أسبوعي وموضوعات الأسابيع الأربعة باختصار. "
    + "(5) الخطوة التالية، واعرض حفظ الفكرة لمتابعة تطويرها. "
    + "قاعدة صارمة: لا تعرض أي فجوة فرصة مؤكدة ما لم توجد إشارات طلب موثقة في الأدلة؛ "
    + "وإن غابت قل صراحة إنها فجوة عرض غير مؤكدة الطلب. عناوين الفيديوهات اقتراحات إبداعية لا حقائق. "
    + "لا تخترع قناة أو رقمًا خارج الأدلة. رد بنفس لغة المستخدم ولهجته.";
  var arbiter = await callModelWithFallback(provider, arbiterPrompt, turns,
    evidenceBlock + "\n\nآراء المجلس:\n" + opinions + "\n\nفكرة المستخدم: " + message,
    { temperature: 0.5, maxTokens: 2400 });
  return opinions + "\n\n⚖️ المحكّم النهائي:\n" + arbiter.trim();
}

/* =====================================================================
   9) Conversation Memory — حفظ واسترجاع عبر Supabase عند توفره
   ===================================================================== */
async function persistTurn(ctx, provider, message, reply, evidence, intentInfo) {
  var result = { saved: false, conversationId: ctx.conversationId, note: null, demandSignal: false };
  if (!ctx.cfg) {
    result.note = "الحفظ في Supabase غير مفعّل بعد (مفاتيحه لم تُضبط في متغيرات البيئة).";
    return result;
  }
  if (!ctx.userId) {
    result.note = "لم تُحفظ الرسالة: لا توجد جلسة مستخدم موثقة.";
  } else {
    try {
      var convId = ctx.conversationId;
      if (!convId) {
        var fc = await fetchWithTimeout(ctx.cfg.url + "/rest/v1/conversations", {
          method: "POST",
          headers: sbHeaders(ctx.cfg, { "Prefer": "return=representation" }),
          body: JSON.stringify([{
            user_id: ctx.userId, title: message.slice(0, 80),
            mode: ctx.mode, model_provider: provider,
            last_message_at: new Date().toISOString()
          }])
        }, 10000);
        if (!fc.res.ok) { fc.clear(); throw new Error("إنشاء المحادثة فشل (HTTP " + fc.res.status + ")"); }
        var created = await fc.res.json(); fc.clear();
        convId = created && created[0] && created[0].id;
        if (!convId) throw new Error("Supabase لم يرجع معرّف المحادثة");
      }
      var fm = await fetchWithTimeout(ctx.cfg.url + "/rest/v1/messages", {
        method: "POST",
        headers: sbHeaders(ctx.cfg, { "Prefer": "return=minimal" }),
        body: JSON.stringify([
          { conversation_id: convId, user_id: ctx.userId, role: "user", content: message },
          {
            conversation_id: convId, user_id: ctx.userId, role: "assistant", content: reply,
            metadata: {
              intent: intentInfo.intent,
              cited_rows: evidence.channels.map(function (c) { return c.m; }),
              source: FROZEN_SOURCE
            }
          }
        ])
      }, 10000);
      if (!fm.res.ok) { fm.clear(); throw new Error("حفظ الرسائل فشل (HTTP " + fm.res.status + ")"); }
      fm.clear();
      result.saved = true;
      result.conversationId = convId;
    } catch (e) {
      result.note = "تعذّر الحفظ في Supabase: " + (e && e.message ? e.message : "خطأ غير معروف");
    }
  }
  /* إشارة طلب تلقائية عندما تحتاج النية بيانات ولم تعد الأدوات بشيء. */
  var dataIntents = ["recommend_channels", "learning_path", "evaluate_idea", "channel_details", "live_search"];
  if (dataIntents.indexOf(intentInfo.intent) !== -1 && evidence.channels.length === 0 && evidence.live.length === 0) {
    try {
      var sig = await TOOLS.save_demand_signal.run(
        Object.assign({}, ctx, { conversationId: result.conversationId }),
        { query: message, reason: "no_results", matchedCount: 0 }
      );
      result.demandSignal = !!sig.ok;
    } catch (e) { result.demandSignal = false; }
  }
  return result;
}

/* =====================================================================
   المعالج — خط أنابيب الـOrchestrator
   ===================================================================== */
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

function sseSend(res, event, data) {
  res.write("event: " + event + "\n");
  res.write("data: " + JSON.stringify(data) + "\n\n");
}

var TOOL_STATUS = {
  search_channels: "🔎 ببحث في قاعدة بيانات القنوات…",
  compare_channels: "⚖️ بقارن القنوات بالأرقام الموثقة…",
  get_channel_details: "📄 بسترجع تفاصيل القناة…",
  search_youtube_live: "📡 ببحث حيًا في يوتيوب…",
  analyze_content_gaps: "🗺️ بحلّل فجوات المجال وتشبعه…",
  build_learning_path: "🧭 ببني مسار التعلم…",
  evaluate_channel_idea: "💡 بجمع المنافسين والفجوات لفكرتك…",
  search_youtube_videos: "🎬 ببحث حيًا عن فيديوهات…",
  get_youtube_channel: "📡 بجلب بيانات القناة الحية…",
  update_channel_data: "🔄 برصد القناة حيًا وأقارن بلقطة الحصر…",
  discover_new_channels: "🧭 بكتشف قنوات خارج الحصر…",
  analyze_studio_idea: "🏭 بحلّل الفكرة: منافسون وفجوات وإشارات طلب…",
  list_saved_ideas: "🗂️ بجلب أفكارك المحفوظة…",
  save_demand_signal: "📝 بسجّل الطلب…",
  save_idea: "💾 بحفظ الفكرة…"
};

async function handler(req, res) {
  function jsonReply(status, obj) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json(obj);
  }
  if (req.method !== "POST") {
    jsonReply(405, { ok: false, error: "استخدم POST {message, model, mode, history, stream}." });
    return;
  }
  var body = await readBody(req);
  if (!body) { jsonReply(400, { ok: false, error: "جسم الطلب مش JSON سليم." }); return; }

  var message = (body.message || "").toString().trim();
  var provider = (body.model || "gemini").toString().trim().toLowerCase();
  var mode = body.mode === "studio" ? "studio" : "explore";
  var history = Array.isArray(body.history) ? body.history : [];
  var wantStream = body.stream === true;
  var conversationId = body.conversationId ? String(body.conversationId) : null;

  if (!message) { jsonReply(400, { ok: false, error: "اكتب رسالة الأول." }); return; }
  if (!PROVIDERS[provider]) {
    jsonReply(400, { ok: false, error: "النموذج لازم يكون gemini أو groq أو grok." });
    return;
  }

  var data;
  try { data = loadData(); } catch (e) {
    jsonReply(500, { ok: false, error: "تعذّر تحميل بيانات الحصر على الخادم — أعد النشر وتأكد أن data/manara_v1.1.json مضمّن في الحزمة." });
    return;
  }

  var providerObj = resolveProvider(provider);
  var apiKey = providerObj.apiKey;
  var modelName = providerObj.modelName;

  /* سياق التنفيذ + هوية المستخدم وذاكرة محادثة سابقة مسموح بها. */
  var cfg = supabaseConfig();
  var userId = null;
  if (cfg) {
    try { userId = await verifyUser(cfg, req); } catch (e) { userId = null; }
    if (userId && conversationId && !history.length) {
      try {
        var savedHistory = await loadConversationHistory(cfg, conversationId, userId);
        if (savedHistory && savedHistory.length) history = savedHistory;
      } catch (e) { /* سياق العميل يكفي */ }
    }
  }
  var turns = normalizeHistory(history);
  var lastCouncil = null;
  for (var hi = history.length - 1; hi >= 0; hi--) {
    if (history[hi] && history[hi].role === "assistant"
      && String(history[hi].text || "").indexOf("المحكّم النهائي") !== -1) {
      lastCouncil = String(history[hi].text);
      break;
    }
  }
  var ctx = {
    data: data, cfg: cfg, userId: userId, conversationId: conversationId,
    mode: mode, message: message, history: history, lastCouncil: lastCouncil
  };

  /* قناة البث: حالات الأدوات أولًا، والإجابة بعد التحقق فقط. */
  var streaming = false;
  function status(text) { if (streaming) sseSend(res, "status", { text: text }); }
  if (wantStream) {
    streaming = true;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store", "Connection": "keep-alive", "X-Accel-Buffering": "no"
    });
  }

  /* بلا مفتاح نموذج: أدوات الحصر وحدها + خطأ صريح — لا رد وهمي. */
  if (!apiKey) {
    var retOnly = retrieveWithContext(data, message, history);
    var noKeyError = "مفتاح " + providerObj.label
      + " مش مضبوط — ضعه في إعدادات Vercel (" + providerObj.envKey + ") ثم أعد النشر. دي أقرب نتائج لطلبك من غير نموذج لغوي:";
    if (streaming) {
      sseSend(res, "error", { error: noKeyError, retrievalOnly: true, channels: retOnly.channels, count: retOnly.count });
      res.end();
    } else {
      jsonReply(200, {
        ok: false, retrievalOnly: true, error: noKeyError,
        channels: retOnly.channels, count: retOnly.count, source: FROZEN_SOURCE
      });
    }
    return;
  }

  try {
    /* 1) Intent Detection */
    status("🧠 بفهم هدفك من سياق المحادثة…");
    var intentInfo = await detectIntent(providerObj, message, turns, mode, data);

    /* 2) Query Planning + 3) Tool Selection */
    var plan = planTools(intentInfo, message, mode, history);

    /* 4) Retrieval + 5) Live Search — تنفيذ الأدوات */
    var toolResults = [];
    for (var i = 0; i < plan.length; i++) {
      var step = plan[i];
      status(TOOL_STATUS[step.tool] || ("🛠️ " + step.tool + "…"));
      var result;
      try {
        result = await TOOLS[step.tool].run(ctx, step.input);
      } catch (e) {
        result = {
          tool: step.tool, ok: false, source: "—", count: 0, channels: [],
          error: "فشل تنفيذ الأداة: " + (e && e.message ? e.message : "خطأ غير معروف")
        };
      }
      result.why = step.why;
      toolResults.push(result);
    }

    /* 6) Evidence — تجميع الأدلة قبل أي إجابة */
    var evidence = collectEvidence(toolResults);
    var meta = {
      intent: intentInfo.intent, intentVia: intentInfo.via,
      mode: mode, model: provider, modelName: modelName,
      tools: toolResults.map(function (r) {
        return { tool: r.tool, ok: r.ok, count: r.count, source: r.source, why: r.why };
      }),
      channels: evidence.channels, count: evidence.channels.length,
      source: FROZEN_SOURCE,
      visual: (toolResults.filter(function (r) { return r.data && r.data.visual; })[0] || {}).data
        ? toolResults.filter(function (r) { return r.data && r.data.visual; })[0].data.visual
        : null
    };
    if (streaming) sseSend(res, "meta", meta);

    /* 7) Response Generation — كاملة خادميًا قبل العرض.
       في الاستوديو: نقاش توضيحي أولًا، والمجلس عند اكتمال الفكرة أو طلبه. */
    var system = buildSystemPrompt(mode);
    var evidenceBlock = buildEvidenceBlock(intentInfo, toolResults);
    var reply;
    var useCouncil = intentInfo.intent === "evaluate_idea"
      && evidence.channels.length > 0
      && (intentInfo.council_requested || !intentInfo.clarifying_needed);
    if (useCouncil) {
      reply = await runCouncil(providerObj, turns, message, evidenceBlock, status);
    } else {
      status("✍️ بصيغ الإجابة من الأدلة…");
      reply = await callModelWithFallback(providerObj, system, turns,
        evidenceBlock + "\n\nرسالة المستخدم: " + message, { temperature: 0.65 }, status);
    }

    /* 6-ب) Evidence Validation + إصلاح واحد عند المخالفة */
    var violations = validateEvidence(reply, evidence);
    if (violations.length) {
      status("🔍 براجع مطابقة الإجابة للأدلة…");
      try {
        var repaired = await callModelWithFallback(providerObj, system, turns,
          evidenceBlock + "\n\nرسالة المستخدم: " + message
          + "\n\n[تعليمة إصلاح إلزامية] إجابتك السابقة خالفت الأدلة: "
          + violations.join("؛ ")
          + ". أعد صياغة الإجابة معتمدًا على نتائج الأدوات فقط، واحذف أي قناة أو رقم غير موجود فيها.",
          {}, status);
        if (!validateEvidence(repaired, evidence).length) {
          reply = repaired;
          violations = [];
        }
      } catch (e) { /* نبقي الأصل مع تنبيه التحقق أدناه */ }
    }
    if (violations.length) {
      reply += "\n\n⚠️ تنبيه تحقق: بعض الاستشهادات في الرد لم تطابق نتائج الأدوات ("
        + violations.join("؛ ") + ") — اعتمد على بطاقات القنوات المعروضة فقط.";
    }

    /* مراجعة Grok اختيارية — فقط بطلب صريح ومفتاح موجود، لا تلقائيًا. */
    var reviewNote = null;
    if (body.reviewWithGrok === true && provider !== "grok") {
      var grok = resolveProvider("grok");
      if (!grok.apiKey) {
        reviewNote = "مراجعة Grok غير متاحة: GROK_API_KEY غير مضبوط في متغيرات البيئة.";
      } else {
        status("🧐 Grok بيراجع الإجابة…");
        try {
          var critique = await callModel(grok,
            "أنت ناقد متخصص في خطط القنوات والمحتوى العربي. راجع الإجابة المقترحة مقابل الأدلة فقط: "
            + "هل كل قناة ورقم مطابق؟ ما نقاط الضعف أو وجهة النظر البديلة؟ كن مختصرًا ولا تُدخل أرقامًا أو قنوات جديدة.",
            turns,
            evidenceBlock + "\n\nالإجابة المقترحة:\n" + reply,
            { temperature: 0.3, maxTokens: 800 });
          reply += "\n\n— مراجعة Grok:\n" + critique;
        } catch (e) {
          reviewNote = "تعذّرت مراجعة Grok: " + (e && e.message ? e.message : "خطأ غير معروف");
        }
      }
    }

    /* 8) Source Attribution — بطلب المستخدمة: لا سطر مصدر في الرد */
    reply = stripLeakedReasoning(stripInternalSourceMessage(reply + sourceAttribution(toolResults)));

    /* 9) Conversation Memory */
    var saved = await persistTurn(ctx, provider, message, reply, evidence, intentInfo);

    if (streaming) {
      /* بث الإجابة المتحقق منها على أجزاء */
      var chunks = reply.match(/[\s\S]{1,120}/g) || [reply];
      chunks.forEach(function (chunk) { sseSend(res, "delta", { text: chunk }); });
      sseSend(res, "done", Object.assign({}, saved, { reviewNote: reviewNote }));
      res.end();
    } else {
      jsonReply(200, Object.assign({ ok: true, reply: reply, reviewNote: reviewNote }, meta, saved));
    }
  } catch (e) {
    /* فشل النموذج/الشبكة: اعتذار قصير + نتائج قريبة — لا نص خام ولا نتائج وهمية. */
    var rawMsg = (e && e.message) || "";
    var statuses = rawMsg.match(/HTTP \d+/g) || [];
    var quotaHit = /429|quota|rate.?limit|exceeded/i.test(rawMsg);
    var nonQuotaStatus = statuses.some(function (s) { return s !== "HTTP 429"; });
    var errText = (quotaHit && !nonQuotaStatus)
      ? "معلش، حصة النموذج المجانية خلصت النهاردة فمش قادر أتكلم دلوقتي. دي أقرب نتائج لطلبك، وجرّب تاني بعد شوية:"
      : "معلش، النموذج واقع دلوقتي فمش قادر أتكلم. دي أقرب نتائج لطلبك:";
    /* ملحوظة فنية قصيرة للإدارة: سبب التعطل دون نص الخطأ الخام الطويل. */
    if (statuses.length) {
      errText += "\n(ملحوظة فنية: " + rawMsg.split(" || ").map(function (part) {
        var mm = part.match(/^([^:]+):.*?(HTTP \d+)\)?:?\s*(.*)$/);
        if (!mm) return part.slice(0, 40);
        var detail = String(mm[3] || "").replace(/\s+/g, " ").slice(0, 90);
        return mm[1] + " " + mm[2] + (detail ? " — " + detail : "");
      }).join(" · ") + ")";
    }
    var fallback;
    if (typeof intentInfo !== "undefined" && intentInfo && intentInfo.intent === "explain_previous") {
      /* سؤال عن ترشيحات سابقة: اعرض نفس القنوات، لا بحث عشوائي جديد. */
      var prevCards = [];
      for (var hi3 = history.length - 1; hi3 >= 0; hi3--) {
        if (history[hi3] && history[hi3].role === "assistant") {
          var reP = /م\s*(\d{1,4})/g, mp2, seenP = {};
          while ((mp2 = reP.exec(String(history[hi3].text || ""))) !== null && prevCards.length < 6) {
            var rn = parseInt(mp2[1], 10);
            if (seenP[rn]) continue;
            seenP[rn] = 1;
            var fc = findChannel(data, rn);
            if (fc) prevCards.push(channelCard(fc));
          }
          break;
        }
      }
      fallback = { channels: prevCards, count: prevCards.length };
    } else {
      fallback = retrieveWithContext(data, message, history);
    }
    if (streaming) {
      sseSend(res, "error", { error: errText, retrievalOnly: true, channels: fallback.channels, count: fallback.count });
      res.end();
    } else {
      jsonReply(502, {
        ok: false, retrievalOnly: true, error: errText,
        channels: fallback.channels, count: fallback.count, source: FROZEN_SOURCE
      });
    }
  }
}

module.exports = handler;
module.exports.config = { maxDuration: 60 };
module.exports.TOOLS = TOOLS;
module.exports.PROVIDERS = PROVIDERS;
module.exports.resolveProvider = resolveProvider;
module.exports.ytQuotaState = ytQuotaState;
module.exports.retrieve = retrieve;
module.exports.retrieveWithContext = retrieveWithContext;
module.exports.heuristicIntent = heuristicIntent;
module.exports.planTools = planTools;
module.exports.collectEvidence = collectEvidence;
module.exports.validateEvidence = validateEvidence;
module.exports.buildSystemPrompt = buildSystemPrompt;
module.exports.buildEvidenceBlock = buildEvidenceBlock;
module.exports.stripInternalSourceMessage = stripInternalSourceMessage;
module.exports.stripLeakedReasoning = stripLeakedReasoning;
module.exports.normalizeHistory = normalizeHistory;
module.exports.loadData = loadData;
