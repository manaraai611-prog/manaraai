"use strict";
/* منارة — منطق التطبيق (يعمل من data/manara_v1.1.json فقط).
   لا حساب مؤشر هنا: الدرجات والمكونات منقولة كما هي من مؤشر v1.1.
   لا قناة ولا رقم إلا من الملف المجمّد. */

/* ---------- أدوات عامة ---------- */
function fmt(n) {
  if (n === null || n === undefined || n === "") return "—";
  return Number(n).toLocaleString("en-US");
}
function esc(s) {
  return String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function normAr(s) {
  return String(s || "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").toLowerCase();
}
function fmtScore(x) {
  if (x === null || x === undefined) return "—";
  return Number(x).toFixed(2);
}

/* ---------- منطق خالص (قابل للاختبار بدون متصفح) ---------- */

/* جرعة اليوم: تدوير حتمي حسب التاريخ — رقم اليوم من 2026-12-07 mod عدد القنوات. */
function doseIndex(dateStr, total) {
  var start = Date.UTC(2026, 11, 7);
  var d = new Date(dateStr + "T00:00:00Z");
  var days = Math.floor((d.getTime() - start) / 86400000);
  return ((days % total) + total) % total;
}

/* فلترة الترشيح: بحث نصي + مجال + تخصص. */
function filterChannels(channels, q, field, spec) {
  var nq = normAr(q || "");
  return channels.filter(function (c) {
    if (field && c.field !== field) return false;
    if (spec && c.specialty !== spec) return false;
    if (nq) {
      var hay = normAr(c.name + " " + c.sub + " " + c.desc + " " + c.specialty + " " + c.field);
      if (hay.indexOf(nq) === -1) return false;
    }
    return true;
  });
}

/* مسار تعلم من تخصص واحد: مدخل/متوسط/عميق بقاعدة طول شفافة.
   «فيديوهات متوسطة» = 10–30 دقيقة. الأطول يروح العميق كاستثناء مع تنويه. */
function buildPath(specChannels) {
  var sorted = specChannels.slice().sort(function (a, b) { return b.score - a.score; });
  var withLen = sorted.filter(function (c) { return c.lenAvg !== null && c.lenAvg !== undefined; });
  var noLen = sorted.filter(function (c) { return c.lenAvg === null || c.lenAvg === undefined; });
  var mediumLen = withLen.filter(function (c) { return c.lenAvg >= 10 && c.lenAvg <= 30; });
  var used = {};
  function take(list, n, note) {
    var out = [];
    for (var i = 0; i < list.length && out.length < n; i++) {
      if (used[list[i].m]) continue;
      used[list[i].m] = true;
      out.push({ ch: list[i], note: note || "" });
    }
    return out;
  }
  var entry = take(mediumLen, 2, "طوله متوسط (10–30 دقيقة) — مناسب للبداية");
  var medium = take(mediumLen, 2, "طوله متوسط (10–30 دقيقة) — تطبيق وتعمق تدريجي");
  if (medium.length < 2) {
    var longer = withLen.filter(function (c) { return c.lenAvg > 30 && c.lenAvg <= 60; });
    var extra = take(longer, 2 - medium.length, "طوله فوق المتوسط (30–60 دقيقة) — متوسط بالمحتوى والجمهور مش بالطول");
    medium = medium.concat(extra);
  }
  var deep = [];
  if (withLen.length) {
    var longest = withLen.slice().sort(function (a, b) { return b.lenAvg - a.lenAvg; })[0];
    if (!used[longest.m]) {
      used[longest.m] = true;
      deep.push({ ch: longest, note: longest.lenAvg > 30
        ? "الأطول في التخصص (" + longest.lenAvg + " دقيقة) — استثناء في العميق"
        : "الأطول في التخصص — عميق" });
    } else if (entry.length + medium.length === 0) {
      deep.push({ ch: longest, note: "القناة الوحيدة بطول مسجل في التخصص" });
    }
  }
  var notes = [];
  if (noLen.length) notes.push(noLen.length + " قناة في التخصص بلا طول مسجل في الحصر — مش داخلة في ترتيب الطول: " +
    noLen.map(function (c) { return "م" + c.m; }).join("، "));
  if (!deep.length && withLen.length) notes.push("مفيش قناة طويلة (أكتر من 30 دقيقة) في التخصص — المستوى العميق فاضي في الحصر.");
  if (!entry.length && !medium.length && !deep.length)
    notes.push("مفيش قناة في التخصص ده بطول مسجل في الحصر — مفيش مسار مبني على الطول.");
  return { entry: entry, medium: medium, deep: deep, notes: notes, total: sorted.length };
}

/* مجلس الوكلاء — قواعدي من أرقام الحصر، بلا نموذج لغوي.
   الحكم: «واعد كما هو» / «واعد بزاوية معدلة» / «مشبع». */
function councilEval(data, field, specialty, stage, audience) {
  var chans = data.channels.filter(function (c) { return c.field === field && c.specialty === specialty; });
  var n = chans.length;
  var fieldSize = data.fields.filter(function (f) { return f.name === field; })[0].count;
  var share = fieldSize ? n / fieldSize : 0;
  var med = data.meta.medianFollowers;
  var foll = chans.map(function (c) { return c.followers; }).filter(function (x) { return x !== null; }).sort(function (a, b) { return a - b; });
  var specMedian = foll.length ? foll[Math.floor(foll.length / 2)] : null;
  var staleShare = n ? chans.filter(function (c) { return c.stale; }).length / n : 0;
  var unreviewed = chans.filter(function (c) { return c.reviewStatus === "مقترح لم يراجع"; }).length;

  var stageGap = false, stageCount = null;
  if (field === "التعليم المدرسي" && stage) {
    var row = null;
    for (var i = 0; i < data.gaps.stageMatrix.length; i++)
      if (data.gaps.stageMatrix[i].specialty === specialty) row = data.gaps.stageMatrix[i];
    if (row) { stageCount = row[stage] || 0; stageGap = stageCount === 0; }
  }

  var market;
  if (share > 0.30) market = "السوق: التخصص ده كبير — " + n + " قناة من " + fieldSize + " في المجال (" + Math.round(share * 100) + "%)، فوق قاعدة الـ30%. المنافسة عالية.";
  else if (n <= 5) market = "السوق: التخصص ده صغير — " + n + " قناة بس في الحصر. فيه مساحة، بس صغر الحجم نفسه ممكن يعني جمهور محدود.";
  else market = "السوق: التخصص ده متوسط — " + n + " قناة من " + fieldSize + " في المجال (" + Math.round(share * 100) + "%). منافسة موجودة ومش خانقة.";

  var aud;
  if (specMedian === null) aud = "الجمهور: مفيش أرقام متابعين كافية في التخصص ده للحكم على حجم الجمهور.";
  else if (specMedian < med) aud = "الجمهور: وسيط المتابعين في التخصص " + fmt(specMedian) + " — أقل من وسيط الحصر (" + fmt(med) + "). جمهور متخصص أصغر، مش جماهيري.";
  else aud = "الجمهور: وسيط المتابعين في التخصص " + fmt(specMedian) + " — فوق وسيط الحصر (" + fmt(med) + "). فيه جمهور واسع للموضوع.";

  var criticBits = [];
  if (stage === "جامعي") criticBits.push("الفكرة بتستهدف المرحلة الجامعية — والجامعي 0 قناة في الحصر كله. دي فجوة في الحصر، مش دليل سوق: لازم تحقق بره الحصر قبل ما تعتبرها فرصة.");
  if (stageGap) criticBits.push("مرحلة «" + stage + "» فاضية في التخصص ده في الحصر (" + (stageCount === null ? "بلا بيانات" : stageCount + " قناة") + ") — الفراغ ده في الحصر مش إثبات طلب في السوق.");
  if (unreviewed) criticBits.push(unreviewed + " قناة في التخصص لسه «مقترح لم يراجع» — تصنيفها مش نهائي.");
  if (staleShare > 0.5) criticBits.push("أكتر من نص قنوات التخصص (" + Math.round(staleShare * 100) + "%) رصدها قديم (أقدم من 30 يومًا) — الأرقام دي لقطة قديمة.");
  if (!criticBits.length) criticBits.push("مفيش تحفظ رقمي قوي من الحصر على الفكرة دي — التحفظات الباقية محتوى وأسلوب، مش أرقام.");
  var critic = "الناقد: " + criticBits.join(" ");

  var verdict, vclass, angle = "";
  if (stage === "جامعي") {
    verdict = "واعد بزاوية معدلة"; vclass = "mid";
    angle = "الزاوية: محتوى جامعي صريح (منهج جامعي/مهارات مهنية) — والتحقق من الطلب بره الحصر قبل الإنتاج.";
  } else if (share > 0.30 && !stageGap) {
    verdict = "مشبع"; vclass = "bad";
    angle = "الزاوية المقترحة لو مصر: تخصص فرعي ضيق جدًا مش مغطى في الحصر، أو جمهور مختلف تمامًا — غير كده السوق مشبع.";
  } else if (n <= 5) {
    verdict = "واعد كما هو"; vclass = "good";
    angle = "الزاوية: التخصص نفسه هو الزاوية — صغير ونادر في الحصر.";
  } else {
    verdict = "واعد بزاوية معدلة"; vclass = "mid";
    angle = stageGap
      ? "الزاوية: قناة مخصصة لمرحلة «" + stage + "» تحديدًا — المرحلة دي فاضية في التخصص في الحصر."
      : "الزاوية: تميّز بالجمهور («" + audience + "») أو بالأسلوب (شرح مبسط/تطبيق عملي) عن القنوات الموجودة.";
  }
  return { market: market, audience: aud, critic: critic, verdict: verdict, vclass: vclass, angle: angle, n: n, share: share };
}

/* ---------- منطق وضع الصانع (خالص — من data/manara_v1.1.json فقط) ---------- */

function medianOf(arr) {
  var a = arr.filter(function (x) { return x !== null && x !== undefined && !isNaN(x); })
    .sort(function (x, y) { return x - y; });
  if (!a.length) return null;
  var mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

/* صيغ المحتوى الغالبة: مطابقة كلمات في «نوع المحتوى» + «التخصص الفرعي».
   القناة ممكن تتعد في أكتر من صيغة — الأعداد دي إشارة، مش تصنيف حصري. */
var FORMAT_RULES = [
  { key: "فيديوهات قصيرة / Shorts", re: /shorts|قصير/ },
  { key: "بودكاست وحوارات ومقابلات", re: /بودكاست|حوارات|مقابلات|لقاءات/ },
  { key: "تعليمي وشرح دروس", re: /تعليم|شرح|دروس|دورة/ },
  { key: "مراجعات ومقارنات وتجارب", re: /مراجعات|مراجعة|مقارنات|فتح صناديق|تجربة استخدام|تجربه/ },
  { key: "وثائقيات", re: /وثائقي/ },
  { key: "أخبار وتغطيات", re: /أخبار|تغطية/ },
  { key: "بث مباشر", re: /بث مباشر|بث حي/ }
];
function formatBuckets(channels) {
  return FORMAT_RULES.map(function (r) {
    var n = 0;
    channels.forEach(function (c) {
      var hay = (c.type || "") + " " + (c.sub || "");
      if (r.re.test(hay)) n++;
    });
    return { name: r.key, count: n };
  }).filter(function (b) { return b.count > 0; })
    .sort(function (a, b) { return b.count - a.count; });
}

/* تحليل مجال كامل لوضع الصانع: فجوات + أرقام البدء — كله محسوب من الـJSON. */
function fieldCreatorData(data, field) {
  var chans = data.channels.filter(function (c) { return c.field === field; });
  var total = chans.length;
  var specs = data.specialties.filter(function (s) { return s.field === field; })
    .slice().sort(function (a, b) { return a.count - b.count; });
  var byM = {};
  data.channels.forEach(function (c) { byM[c.m] = c; });

  var singletons = specs.filter(function (s) { return s.count === 1; }).map(function (s) {
    var ch = null;
    for (var i = 0; i < chans.length; i++) if (chans[i].specialty === s.name) ch = chans[i];
    var w = null;
    for (var j = 0; j < data.watchlist.length; j++) if (ch && data.watchlist[j].m === ch.m) w = data.watchlist[j];
    var alt = null;
    for (var k = 0; k < data.alternatives.length; k++) if (ch && data.alternatives[k].channelM === ch.m) alt = data.alternatives[k];
    return { specialty: s.name, ch: ch, threatened: !!(w && w.threatened),
      watchNote: w ? w.note : "", alt: alt };
  });
  var saturated = specs.filter(function (s) { return total && s.count / total > 0.30; })
    .map(function (s) { return { name: s.name, count: s.count, share: s.count / total }; });
  var small = specs.filter(function (s) { return s.count <= 5; });

  var lens = chans.map(function (c) { return c.lenAvg; }).filter(function (x) { return x !== null && x !== undefined; });
  var allLens = data.channels.map(function (c) { return c.lenAvg; }).filter(function (x) { return x !== null && x !== undefined; });
  var allMin = data.channels.map(function (c) { return c.lenMin; }).filter(function (x) { return x !== null && x !== undefined; });
  var lenStats = {
    n: lens.length, noLen: total - lens.length, median: medianOf(lens),
    medium: lens.filter(function (x) { return x >= 10 && x <= 30; }).length,
    long: lens.filter(function (x) { return x > 30; }).length,
    short: lens.filter(function (x) { return x < 10; }).length
  };
  var platDist = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  chans.forEach(function (c) { if (platDist[c.platforms] !== undefined) platDist[c.platforms]++; });
  var top = chans.slice().sort(function (a, b) { return b.score - a.score; }).slice(0, 5);

  var stageInfo = null;
  if (field === "التعليم المدرسي") {
    stageInfo = { counts: data.gaps.stageCounts, rows: data.gaps.stageMatrix, emptyCells: data.gaps.emptyCells };
  }
  var alts = data.alternatives.filter(function (a) { return byM[a.channelM] && byM[a.channelM].field === field; });

  return {
    field: field, total: total, specCount: specs.length, specs: specs,
    singletons: singletons, saturated: saturated, small: small,
    lenStats: lenStats, globalMedian: medianOf(allLens), globalMinMedian: medianOf(allMin),
    formats: formatBuckets(chans), platDist: platDist,
    postsMedian: medianOf(chans.map(function (c) { return c.posts; })),
    follMedian: medianOf(chans.map(function (c) { return c.followers; })),
    top: top, stageInfo: stageInfo, alternatives: alts,
    universityAll: data.gaps.universityChannels
  };
}

/* استرجاع محلي (خالص) — مرآة لمنطق الاسترجاع في api/chat.js (retrieve):
   صف مباشر «م31» / الكنوز / جرعة اليوم / المهددون / بحث موزون
   (الاسم +6، التخصص +5، المجال +3، التخصص الفرعي +2، الوصف +1، +10 لو
   الاستعلام كاملًا في الاسم أو التخصص) — أعلى 8. */
var STOP_WORDS = {
  "من": 1, "في": 1, "الي": 1, "عن": 1, "علي": 1, "ما": 1, "هل": 1, "لو": 1,
  "ان": 1, "كان": 1, "اريد": 1, "عايز": 1, "عايزه": 1, "عاوز": 1, "عاوزه": 1,
  "قناه": 1, "قنوات": 1, "رشح": 1, "رشحلي": 1, "اقترح": 1, "اقترحلي": 1,
  "هات": 1, "قولي": 1, "ايه": 1, "افضل": 1, "احسن": 1, "لي": 1, "دي": 1,
  "ده": 1, "هو": 1, "هي": 1, "مش": 1, "مع": 1, "او": 1, "لدي": 1, "عند": 1,
  "اسم": 1, "اسمها": 1, "بتاع": 1, "بتاعه": 1, "كده": 1
};
function localRetrieve(data, q) {
  if (!data) return [];
  var nq = normAr(q).trim();
  var chans = data.channels;

  var mRow = String(q).match(/م\s*(\d{1,4})/);
  if (mRow) {
    var n = parseInt(mRow[1], 10);
    for (var i = 0; i < chans.length; i++) if (chans[i].m === n) return [chans[i]];
    return [];
  }
  if (/كنوز|مخفي/.test(nq)) {
    var t = [];
    data.treasures.forEach(function (tr) {
      for (var j = 0; j < chans.length; j++) if (chans[j].m === tr.m) t.push(chans[j]);
    });
    return t;
  }
  if (/جرع/.test(nq)) {
    var now = new Date();
    var ds = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
    return [chans[doseIndex(ds, chans.length)]];
  }
  if (/مهدد/.test(nq)) {
    var th = [];
    data.watchlist.forEach(function (w) {
      if (!w.threatened) return;
      for (var k = 0; k < chans.length; k++) if (chans[k].m === w.m) th.push(chans[k]);
    });
    return th;
  }

  var toks = nq.split(/[^a-z0-9\u0600-\u06FF]+/)
    .filter(function (x) { return x.length >= 2 && !STOP_WORDS[x]; });
  if (!toks.length) return [];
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
  return scored.slice(0, 8).map(function (x) { return x.c; });
}

if (typeof module !== "undefined") {
  module.exports = { fmt: fmt, esc: esc, normAr: normAr, doseIndex: doseIndex,
    filterChannels: filterChannels, buildPath: buildPath, councilEval: councilEval,
    medianOf: medianOf, formatBuckets: formatBuckets, fieldCreatorData: fieldCreatorData,
    localRetrieve: localRetrieve };
}

/* ---------- طبقة العرض (متصفح فقط) ---------- */
if (typeof document !== "undefined") {
  var DATA = null;

  function byId(id) { return document.getElementById(id); }
  function chCard(c, showScore, extraNote) {
    var badges = "";
    if (c.stale) badges += '<span class="badge stale">رصد قديم</span>';
    if (c.verify === "نعم") badges += '<span class="badge flag">للتحقق</span>';
    if (c.reviewStatus === "مقترح لم يراجع") badges += '<span class="badge review">مقترح لم يراجع</span>';
    var h = '<div class="ch"><h4><span class="m">م' + c.m + '</span> ' + esc(c.name) + badges + '</h4>'
      + '<div class="meta">' + esc(c.field) + ' / ' + esc(c.specialty)
      + ' — <b>' + fmt(c.followers) + ' متابع</b> — رصد ' + esc(c.obsDate || "بلا تاريخ") + '</div>';
    if (c.yt) h += '<div class="meta"><a href="' + esc(c.yt) + '" target="_blank" rel="noopener">رابط يوتيوب</a>'
      + ' · المنشورات: ' + fmt(c.posts)
      + ' · متوسط الطول: ' + (c.lenAvg === null ? "—" : c.lenAvg + " دقيقة")
      + ' · المنصات: ' + c.platforms + '/5</div>';
    if (c.sub) h += '<div class="desc">' + esc(c.sub) + '</div>';
    if (showScore && c.score !== null && c.score !== undefined) {
      h += '<div class="score">المؤشر: <b>' + fmtScore(c.score) + '</b> / 92.67</div>'
        + '<div class="comp"><span>ندرة <b>' + fmtScore(c.comp.rarity) + '</b>/31.25</span>'
        + '<span>غزارة <b>' + fmtScore(c.comp.abundance) + '</b>/31.25</span>'
        + '<span>جمهور <b>' + fmtScore(c.comp.audience) + '</b>/12.5</span>'
        + '<span>حضور <b>' + fmtScore(c.comp.cross) + '</b>/12.5</span>'
        + '<span>امتداد <b>' + fmtScore(c.comp.extension) + '</b>/12.5</span></div>';
    }
    if (c.note) h += '<div class="desc">ملاحظة: ' + esc(c.note) + '</div>';
    if (extraNote) h += '<div class="desc">ملاحظة: ' + esc(extraNote) + '</div>';
    h += '<div class="live" data-live="' + c.m + '" style="display:none"></div>';
    h += '<div><button class="btn small" type="button" data-check="' + c.m + '">تحقق حي</button></div>';
    h += '</div>';
    return h;
  }

  function liveCheck(m, btn) {
    var c = null;
    for (var i = 0; i < DATA.channels.length; i++) if (DATA.channels[i].m === m) c = DATA.channels[i];
    var card = btn && btn.closest ? btn.closest(".ch") : null;
    var out = card ? card.querySelector("[data-live]") : document.querySelector('[data-live="' + m + '"]');
    if (!c || !out) return;
    var param = c.ytChannelId ? "id=" + encodeURIComponent(c.ytChannelId)
      : c.ytHandle ? "handle=" + encodeURIComponent(c.ytHandle) : null;
    if (!param) { out.style.display = "block"; out.textContent = "مفيش رابط يوتيوب مسجل للقناة دي في الحصر."; return; }
    out.style.display = "block";
    out.textContent = "جارٍ التحقق الحي…";
    fetch("/api/youtube?" + param).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok || !res.j.ok) {
          out.textContent = "التحقق الحي مش متاح: " + (res.j.error || ("HTTP " + res.ok));
          return;
        }
        var diff = (c.followers !== null && res.j.subscribers !== null)
          ? " — الفرق عن الحصر: " + fmt(res.j.subscribers - c.followers) : "";
        out.innerHTML = "حي (وقت الاستدعاء " + esc(res.j.calledAt) + "): المتابعون <b>"
          + fmt(res.j.subscribers) + "</b> · الفيديوهات <b>" + fmt(res.j.videoCount)
          + "</b>" + esc(diff) + ". الرقم الحي من YouTube، والرقم الأصلي لقطة بتاريخ " + esc(c.obsDate || "بلا تاريخ") + ".";
      })
      .catch(function () {
        out.textContent = "التحقق الحي مش متاح: التطبيق مفتوح من ملف محلي أو الدالة مش شغالة — انشره على Vercel أو شغّل خادم محلي.";
      });
  }

  document.addEventListener("click", function (e) {
    var t = e.target;
    var b = t && t.getAttribute ? t.getAttribute("data-check") : null;
    if (b) liveCheck(parseInt(b, 10), t);
    var fb = closestAttr(t, "data-field");
    if (fb) renderCreatorField(fb.getAttribute("data-field"));
  });

  function fillSelect(sel, items, firstLabel) {
    sel.innerHTML = "";
    var o0 = document.createElement("option");
    o0.value = ""; o0.textContent = firstLabel; sel.appendChild(o0);
    items.forEach(function (it) {
      var o = document.createElement("option");
      o.value = it.value; o.textContent = it.label; sel.appendChild(o);
    });
  }

  /* --- المحادثة (الواجهة الأولى) --- */
  var chatHistory = [];

  function showView(which) {
    byId("chatView").hidden = which !== "chat";
    byId("creatorView").hidden = which !== "creator";
    window.scrollTo(0, 0);
  }

  /* --- اختيار الدور (قرار الدكتور 2026-12-07) --- */
  var currentRole = null;
  var creatorField = "";

  function chooseRole(role) {
    currentRole = role;
    var badge = byId("roleBadge");
    badge.hidden = false;
    badge.textContent = role === "creator" ? "الدور: صانع محتوى" : "الدور: مستفيد / متعلم";
    byId("roleGate").hidden = true;
    if (role === "creator") {
      showView("creator");
      if (!creatorField) renderFieldGrid();
    } else {
      showView("chat");
    }
  }

  function openRoleGate() { byId("roleGate").hidden = false; }

  /* --- وضع الصانع: شبكة المجالات + تحليل المجال المختار --- */
  function renderFieldGrid() {
    var g = byId("fieldGrid");
    g.innerHTML = DATA.fields.map(function (f) {
      return '<button class="field-btn' + (creatorField === f.name ? ' active' : '') + '" type="button" data-field="' + esc(f.name) + '">' + esc(f.name) + '<span>' + f.count + ' قناة</span></button>';
    }).join("");
  }

  function closestAttr(el, attr) {
    while (el && el !== document) {
      if (el.getAttribute && el.getAttribute(attr)) return el;
      el = el.parentNode;
    }
    return null;
  }

  function renderCreatorField(field) {
    creatorField = field;
    renderFieldGrid();
    var d = fieldCreatorData(DATA, field);
    var h = "";

    /* ملخص المجال */
    h += '<div class="tiles">'
      + '<div class="tile"><span>قنوات المجال</span><b>' + fmt(d.total) + '</b></div>'
      + '<div class="tile"><span>التخصصات</span><b>' + d.specCount + '</b></div>'
      + '<div class="tile"><span>وسيط المتابعين</span><b>' + fmt(d.follMedian) + '</b></div>'
      + '<div class="tile"><span>وسيط المنشورات</span><b>' + fmt(d.postsMedian) + '</b></div>'
      + '</div>';

    /* 2. تحليل الفجوات */
    h += '<section class="card"><h3>2. تحليل فجوات المجال — ' + esc(field) + '</h3>'
      + '<p class="warn">دي فجوات <strong>في الحصر</strong> — مش بالضرورة فجوات في السوق. غياب تخصص أو مرحلة من الحصر لا يثبت غيابها من السوق.</p>';
    h += '<h4>أحجام التخصصات (من الأصغر للأكبر)</h4><div class="bars">'
      + d.specs.map(function (s) {
          var pct = d.total ? Math.round(s.count / d.total * 100) : 0;
          return '<div class="bar-row"><span class="bar-label">' + esc(s.name) + '</span>'
            + '<span class="bar"><span style="width:' + Math.max(pct, 2) + '%"></span></span>'
            + '<span class="bar-num">' + s.count + ' (' + pct + '%)</span></div>';
        }).join("") + '</div>';
    if (d.small.length) {
      h += '<h4>أصغر التخصصات (5 قنوات أو أقل) — ' + d.small.length + '</h4><p>'
        + d.small.map(function (s) { return esc(s.name) + ' (' + s.count + ')'; }).join(' · ') + '</p>';
    }
    if (d.singletons.length) {
      h += '<h4>تخصصات أحادية القناة — ' + d.singletons.length + '</h4>';
      d.singletons.forEach(function (sg) {
        if (sg.ch) h += chCard(sg.ch, true);
        var st = sg.threatened
          ? '<span class="badge flag">مهدد — تخصص بقناة واحدة بلا بدائل</span>'
          : (sg.alt ? '<span class="badge">له بديل معروف في جدول البدائل (م' + sg.alt.nearestM + ')</span>'
            : '<span class="badge">أحادي القناة — مستبعد من «مهدد» (تخصص عام/سلة)</span>');
        h += '<p class="why">' + st + (sg.watchNote ? ' — ' + esc(sg.watchNote) : '') + '</p>';
      });
    } else {
      h += '<p class="note">مفيش تخصص أحادي القناة في المجال ده.</p>';
    }
    if (d.saturated.length) {
      h += '<h4>الأكثر تشبعًا (فوق قاعدة 30% من المجال)</h4><p>'
        + d.saturated.map(function (s) { return esc(s.name) + ' — ' + s.count + ' قناة (' + Math.round(s.share * 1000) / 10 + '% من المجال)'; }).join(' · ')
        + '</p><p class="why">التخصص اللي فوق 30% يعتبر مشبعًا إلا لو معتمد كاستثناء — دخوله منافسة مباشرة مع قنوات كتير.</p>';
    } else {
      h += '<p class="note">مفيش تخصص في المجال ده فوق قاعدة 30% — مفيش تخصص مهيمن رقميًا.</p>';
    }
    if (d.stageInfo) {
      h += '<h4>فجوات المراحل (التعليم المدرسي — 179 قناة)</h4>'
        + '<table><tr><th>المرحلة</th><th>عدد القنوات</th></tr>'
        + Object.keys(d.stageInfo.counts).map(function (k) { return "<tr><td>" + esc(k) + "</td><td>" + d.stageInfo.counts[k] + "</td></tr>"; }).join("") + '</table>'
        + '<table><tr><th>التخصص</th><th>ثانوي</th><th>ابتدائي/تأسيس</th><th>عام</th><th>إعدادي/متوسط</th><th>جامعي</th></tr>'
        + d.stageInfo.rows.map(function (r) {
            return "<tr><td>" + esc(r.specialty) + "</td><td>" + r["ثانوي"] + "</td><td>" + r["ابتدائي/تأسيس"] + "</td><td>" + r["عام/غير محدد"] + "</td><td>" + r["إعدادي/متوسط"] + "</td><td>" + r["جامعي"] + "</td></tr>";
          }).join("") + '</table>'
        + '<p><strong>خلايا فارغة (' + d.stageInfo.emptyCells.length + '):</strong> ' + d.stageInfo.emptyCells.map(esc).join(' · ') + '</p>'
        + '<p class="why">المرحلة الجامعية 0 قناة في الحصر كله — فجوة في الحصر، مش إثبات إن السوق فاضي.</p>';
    } else {
      h += '<h4>فجوات المراحل</h4><p>عمود المرحلة معبّأ في التعليم المدرسي وحده — فمفيش فجوات مراحل محسوبة للمجال ده. بس للعلم: المرحلة الجامعية = <strong>0 قناة</strong> في الحصر كله (958 قناة).</p>';
    }
    if (d.alternatives.length) {
      h += '<h4>بدائل معروفة عبر المجالات (جدول يدوي)</h4><table><tr><th>التخصص الأحادي</th><th>القناة</th><th>البديل (التخصص)</th><th>أقرب بديل</th></tr>'
        + d.alternatives.map(function (a) {
            return "<tr><td>" + esc(a.specialty) + "</td><td>م" + a.channelM + "</td><td>" + esc(a.altSpecialty) + "</td><td>م" + a.nearestM + "</td></tr>";
          }).join("") + '</table>';
    }
    h += '</section>';

    /* 3. ازاي تبدأ تصنع المحتوى */
    var ls = d.lenStats;
    h += '<section class="card"><h3>3. ازاي تبدأ تصنع المحتوى في المجال ده</h3>'
      + '<h4>أطوال الفيديوهات في المجال</h4>'
      + '<p>وسيط متوسط طول الفيديو في المجال: <b>' + (ls.median === null ? '—' : ls.median + ' دقيقة') + '</b> (من ' + ls.n + ' قناة بطول مسجل' + (ls.noLen ? '، و' + ls.noLen + ' قناة بلا طول مسجل في الحصر' : '') + '). وسيط الحصر كله: 17 دقيقة (وسيط الحد الأدنى للطول: 15 دقيقة — الرقم المذكور في المسارات).</p>'
      + '<p>«فيديوهات متوسطة» = 10–30 دقيقة: <b>' + ls.medium + ' قناة</b> (' + (ls.n ? Math.round(ls.medium / ls.n * 100) : 0) + '%) · طويلة (أكتر من 30 دقيقة): ' + ls.long + ' · قصيرة (أقل من 10 دقائق): ' + ls.short + '.</p>'
      + '<p class="why">البداية الآمنة: فيديوهات متوسطة (10–30 دقيقة) — هي الغالب في الحصر كله، والطويل ييجي بعد ما تثبّت جمهور.</p>';
    if (d.formats.length) {
      h += '<h4>صيغ المحتوى الغالبة في المجال</h4>'
        + '<p class="source">محسوبة بمطابقة كلمات في «نوع المحتوى» و«التخصص الفرعي» — القناة ممكن تتعد في أكتر من صيغة، فالأعداد دي إشارة مش تصنيف حصري.</p><p>'
        + d.formats.map(function (f) { return esc(f.name) + ' — ' + f.count + ' قناة (' + Math.round(f.count / d.total * 100) + '%)'; }).join(' · ') + '</p>';
    }
    h += '<h4>الحضور على منصات تانية غير يوتيوب</h4>'
      + '<p>عدد المنصات المسجلة لكل قناة في المجال (الـJSON فيه العدد بس 0–5، مش أسماء المنصات — تفصيل المنصة بالاسم في الملف النظيف بس): '
      + [0, 1, 2, 3, 4, 5].map(function (n) { return n + ' منصات: ' + d.platDist[n] + ' قناة'; }).join(' · ')
      + '.</p><p class="why">قنوات المجال اللي على 5 منصات قليلة — الوجود المتقاطع نفسه ميزة تنافسية، مش شرط للبدء.</p>';
    h += '<h4>إيقاع النشر (مؤشر لا قاعدة)</h4>'
      + '<p>وسيط عدد المنشورات في المجال: <b>' + fmt(d.postsMedian) + ' منشورًا</b> (وسيط الحصر كله: 421). الرقم ده إيقاع تراكمي للقنوات القائمة — مش هدف مطلوب من قناة جديدة في أول شهر.</p>';
    if (d.top.length) {
      h += '<h4>نماذج من المجال — أعلى 5 بالمؤشر (للاسترشاد بأسلوبهم، مش تقليدهم)</h4>'
        + d.top.map(function (c) { return chCard(c, true); }).join("");
    }
    h += '<h4>خطوات عملية — من الفكرة للرفع</h4>'
      + '<ol class="steps">'
      + '<li><b>الفكرة:</b> اختار زاوية من الفجوات أعلاه (تخصص صغير أو مرحلة فاضية في الحصر) — واتأكد بره الحصر إن فيه طلب حقيقي قبل ما تبني عليها.</li>'
      + '<li><b>السيناريو:</b> اكتب نقاط الفيديو قبل التصوير — مقدمة قصيرة، 3–5 نقاط، وخاتمة بدعوة للاشتراك.</li>'
      + '<li><b>التصوير:</b> إضاءة وصوت واضحين أهم من الكاميرا — جرّب بالموبايل قبل أي شراء.</li>'
      + '<li><b>المونتاج:</b> قصّ الزوائد، وحط عناوين على الشاشة للنقاط المهمة.</li>'
      + '<li><b>الرفع:</b> عنوان واضح + وصف فيه الكلمات اللي الناس بتدوّر عليها + صورة مصغرة مقروءة.</li>'
      + '<li><b>المراجعة:</b> بعد أول 3–5 فيديوهات، قارن المشاهدات والتعليقات وعدّل الزاوية — وارجع قيّم الفكرة المعدلة في المجلس تحت.</li>'
      + '</ol>'
      + '<p class="note"><strong>الرفع الفعلي على يوتيوب من التطبيق محتاج OAuth — مؤجل بقرار المرحلة 1</strong> (قراءة بس بمفتاح API). التطبيق ده مفيهوش أي زر رفع، والرفع لما يتفعّل هيكون بعد موافقة صريحة مع توضيح الـscopes والتخزين وإلغاء الوصول.</p>'
      + '</section>';

    /* 4. محاكاة المجلس — مربوطة بالمجال المختار */
    h += '<section class="card"><h3>4. محاكاة الإطلاق — مجلس الوكلاء</h3>'
      + '<p class="source">نفس المجلس القواعدي من القسم 5 (السوق، الجمهور، الناقد، المحكّم) — بس هنا مربوط باختيارك: المجال «' + esc(field) + '» ثابت، واختار التخصص والمرحلة والجمهور.</p>'
      + '<div class="filters">'
      + '<select id="crSpec" aria-label="تخصص الفكرة"></select>'
      + '<select id="crStage" aria-label="المرحلة">'
      + '<option value="">المرحلة: لا ينطبق (خارج التعليم المدرسي)</option>'
      + '<option value="ثانوي">ثانوي</option>'
      + '<option value="إعدادي/متوسط">إعدادي/متوسط</option>'
      + '<option value="ابتدائي/تأسيس">ابتدائي/تأسيس</option>'
      + '<option value="جامعي">جامعي</option>'
      + '<option value="عام/غير محدد">عام/غير محدد</option>'
      + '</select>'
      + '<select id="crAud" aria-label="الجمهور">'
      + '<option value="الجميع">الجمهور: الجميع</option>'
      + '<option value="طلاب">طلاب</option>'
      + '<option value="الكبار">الكبار</option>'
      + '<option value="المبتدئون">المبتدئون</option>'
      + '<option value="متخصصون">متخصصون</option>'
      + '</select>'
      + '<button id="crEval" class="btn" type="button">قيّم الفكرة</button>'
      + '</div><div id="creatorCouncilOut"></div></section>';

    byId("creatorOut").innerHTML = h;
    fillSelect(byId("crSpec"), specOptions(field), "اختار التخصص…");
    byId("crEval").addEventListener("click", renderCreatorCouncil);
    byId("crSpec").addEventListener("change", renderCreatorCouncil);
    byId("crStage").addEventListener("change", renderCreatorCouncil);
    byId("crAud").addEventListener("change", renderCreatorCouncil);
    renderCreatorCouncil();
  }

  /* عرض حكم المجلس — كانت مشتركة مع قسم الاستوديو المحذوف، وبقت لمحاكاة المجلس في وضع الصانع. */
  function verdictHtml(r, stage, aud) {
    var cls = r.vclass === "good" ? "good" : r.vclass === "bad" ? "bad" : "mid";
    return '<div class="agent"><h4>وكيل السوق</h4><p>' + esc(r.market) + '</p></div>'
      + '<div class="agent"><h4>وكيل الجمهور</h4><p>' + esc(r.audience) + (stage ? ' الجمهور المطلوب: ' + esc(aud) + (stage !== "" ? '، المرحلة: ' + esc(stage) : '') + '.' : '') + '</p></div>'
      + '<div class="agent"><h4>وكيل الناقد</h4><p>' + esc(r.critic) + '</p></div>'
      + '<div class="verdict ' + cls + '">حكم المحكّم: ' + esc(r.verdict) + '</div>'
      + '<p>' + esc(r.angle) + '</p>'
      + '<p class="source">التقييم قواعدي من أرقام الحصر (التخصص ' + r.n + ' قناة، ' + Math.round(r.share * 100) + '% من المجال) — مش رأي نموذج لغوي.</p>';
  }

  function renderCreatorCouncil() {
    var spec = byId("crSpec").value, stage = byId("crStage").value, aud = byId("crAud").value;
    var out = byId("creatorCouncilOut");
    if (!spec) { out.innerHTML = '<p class="note">اختار تخصص عشان المجلس يقيّم الفكرة.</p>'; return; }
    var r = councilEval(DATA, creatorField, spec, stage, aud);
    out.innerHTML = verdictHtml(r, stage, aud);
  }

  function addMsg(text, who) {
    var box = byId("chatMessages");
    var d = document.createElement("div");
    d.className = "msg " + who;
    d.textContent = text;
    box.appendChild(d);
    box.scrollTop = box.scrollHeight;
    return d;
  }

  function addMsgHtml(html, who) {
    var box = byId("chatMessages");
    var d = document.createElement("div");
    d.className = "msg " + who;
    d.innerHTML = html;
    box.appendChild(d);
    box.scrollTop = box.scrollHeight;
    return d;
  }

  function renderRetrievalOnly(note, channels) {
    var h = '<div>' + esc(note) + '</div>';
    if (channels && channels.length) {
      h += '<div class="ret-list">' + channels.map(function (c) { return chCard(c, true); }).join("") + '</div>';
    } else {
      h += '<div>مفيش نتائج كافية في الحصر — العدد الموجود فعلًا للموضوع ده هو 0 قناة.</div>';
    }
    addMsgHtml(h, "assistant");
  }

  /* تحليل بصري للمنافسين: أشرطة تخصصات المجال ومتابعي أقرب المنافسين —
     من بيانات meta القادمة من أدوات الخادم فقط. */
  function renderStudioVisual(visual) {
    if (!visual) return;
    function bars(title, items, valueFn, labelFn) {
      if (!items || !items.length) return "";
      var max = Math.max.apply(null, items.map(valueFn).concat([1]));
      var h = '<div class="visual-title">' + esc(title) + '</div>';
      items.forEach(function (it) {
        var v = valueFn(it) || 0;
        h += '<div class="bar-row"><span class="bar-label">' + esc(labelFn(it)) + '</span>'
          + '<span class="bar"><span style="width:' + Math.round(100 * v / max) + '%"></span></span>'
          + '<span class="bar-num">' + v.toLocaleString("en-US") + '</span></div>';
      });
      return h;
    }
    var h = '<div class="visual-title">📈 تحليل بصري — ' + esc(visual.field || "")
      + (visual.specialty ? " / " + esc(visual.specialty) : "") + '</div>';
    h += bars("قنوات كل تخصص في المجال", visual.specialties,
      function (s) { return s.count; }, function (s) { return s.name; });
    h += bars("متابعو أقرب المنافسين (لقطة الحصر)", visual.competitors,
      function (c) { return c.followers || 0; },
      function (c) { return "م" + c.m + " " + c.name; });
    h += bars("شرائح الجمهور المخدومة في المجال", visual.audience,
      function (a) { return a.count; }, function (a) { return a.segment; });
    addMsgHtml(h, "assistant");
  }

  function sendChat() {
    var input = byId("chatInput"), btn = byId("chatSend");
    var text = input.value.trim();
    if (!text || btn.disabled) return;
    var priorHistory = chatHistory.slice(-12);
    addMsg(text, "user");
    chatHistory.push({ role: "user", text: text });
    input.value = "";
    btn.disabled = true; input.disabled = true;
    var bubble = addMsg("…", "loading");
    var model = byId("modelSel").value;
    var mode = currentRole === "creator" ? "studio" : "explore";
    var acc = "", meta = null, finished = false;

    var visualShown = false;
    function finishOk(reply) {
      bubble.className = "msg assistant";
      bubble.textContent = reply;
      chatHistory.push({ role: "assistant", text: reply });
      if (meta && meta.visual && !visualShown) {
        visualShown = true;
        renderStudioVisual(meta.visual);
      }
    }
    function finishRetrievalOnly(note, channels) {
      bubble.remove();
      renderRetrievalOnly(note, channels);
      chatHistory.push({ role: "assistant", text: (note || "") + " (إجابة من الحصر وحده)" });
    }
    function handleEvent(event, data) {
      if (event === "meta") { meta = data; }
      else if (event === "status") {
        if (!acc) { bubble.className = "msg loading"; bubble.textContent = data.text || "…"; }
      }
      else if (event === "delta") {
        acc += data.text || "";
        bubble.className = "msg assistant";
        bubble.textContent = acc;
        var box = byId("chatMessages");
        box.scrollTop = box.scrollHeight;
      } else if (event === "done") {
        finished = true;
        if (acc) finishOk(acc);
        if (data.reviewNote) addMsg(data.reviewNote, "error");
      } else if (event === "error") {
        finished = true;
        if (acc) { finishOk(acc); }
        else finishRetrievalOnly(data.error || "النموذج مش متاح — دي الإجابة من الحصر وحده:", data.channels);
      }
    }

    fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: text, model: model, mode: mode,
        history: priorHistory, stream: true,
        reviewWithGrok: !!(byId("grokReview") && byId("grokReview").checked)
      })
    }).then(function (res) {
      var ctype = res.headers.get("content-type") || "";
      if (ctype.indexOf("text/event-stream") === -1 || !res.body || !res.body.getReader) {
        /* رد JSON (بيئة لا تدعم التدفق): نفس التعامل السابق. */
        return res.json().then(function (j) {
          if (j && j.ok && j.reply) finishOk(j.reply);
          else if (j && j.retrievalOnly) finishRetrievalOnly(j.error, j.channels);
          else { bubble.className = "msg error"; bubble.textContent = "المحادثة مش متاحة: " + ((j && j.error) || ("HTTP " + res.status)); }
        });
      }
      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var buffer = "";
      function pump() {
        return reader.read().then(function (chunk) {
          if (chunk.done) {
            if (!finished && acc) finishOk(acc);
            return;
          }
          buffer += decoder.decode(chunk.value, { stream: true });
          var blocks = buffer.split("\n\n");
          buffer = blocks.pop();
          blocks.forEach(function (block) {
            var event = "message", dataStr = "";
            block.split("\n").forEach(function (line) {
              if (line.indexOf("event:") === 0) event = line.slice(6).trim();
              else if (line.indexOf("data:") === 0) dataStr += line.slice(5).trim();
            });
            if (!dataStr) return;
            try { handleEvent(event, JSON.parse(dataStr)); } catch (e) { /* كتلة ناقصة */ }
          });
          return pump();
        });
      }
      return pump();
    })
    .catch(function () {
      /* الدالة مش متاحة أصلًا (فتح محلي مثلًا): استرجاع من الـJSON المحمّل. */
      if (acc) { finishOk(acc); return; }
      bubble.remove();
      if (DATA) {
        renderRetrievalOnly("المحادثة (النموذج) مش متاحة من هنا — التطبيق مفتوح من ملف محلي أو الدالة مش شغالة. دي الإجابة من الحصر وحده:", localRetrieve(DATA, text));
      } else {
        addMsg("المحادثة مش متاحة: البيانات لسه بتتحمل أو التطبيق مفتوح من ملف محلي — جرّب من خادم محلي أو من النشر على Vercel.", "error");
      }
    })
    .then(function () {
      if (chatHistory.length > 24) chatHistory = chatHistory.slice(-24);
      btn.disabled = false; input.disabled = false; input.focus();
    });
  }

  function initChat() {
    byId("chatForm").addEventListener("submit", function (e) { e.preventDefault(); sendChat(); });
    byId("goCreator").addEventListener("click", function () { chooseRole("creator"); });
    byId("roleLearner").addEventListener("click", function () { chooseRole("learner"); });
    byId("roleCreator").addEventListener("click", function () { chooseRole("creator"); });
    byId("switchRole").addEventListener("click", openRoleGate);
    byId("creatorChat").addEventListener("click", function () { showView("chat"); });
    byId("creatorSwitch").addEventListener("click", openRoleGate);
  }

  /* --- تهيئة --- */
  function specOptions(field) {
    return DATA.specialties.filter(function (s) { return !field || s.field === field; })
      .map(function (s) { return { value: s.name, label: s.name + " (" + s.count + ")" }; });
  }
  initChat();
  initTelegram();

  /* --- ربط Telegram والاشتراكات --- */
  function authHeaders() {
    var token = null;
    try { token = localStorage.getItem("manara_access_token"); } catch (e) { /* بلا تخزين */ }
    return token ? { "Authorization": "Bearer " + token } : {};
  }
  function apiCall(url, method, body) {
    return fetch(url, {
      method: method || "GET",
      headers: Object.assign({ "Content-Type": "application/json" }, authHeaders()),
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) { return r.json(); });
  }
  function tgNote(text) { var el = byId("tgStatus"); if (el) el.textContent = text; }
  function refreshSubs() {
    apiCall("/api/subscriptions").then(function (j) {
      var box = byId("subList");
      if (!box) return;
      if (!j.ok) { box.innerHTML = ""; return; }
      box.innerHTML = (j.subscriptions || []).map(function (s) {
        var state = !s.is_active ? "ملغي"
          : (s.paused_until && new Date(s.paused_until) > new Date()) ? "موقوف مؤقتًا" : "نشط";
        return '<div class="sub-row"><span>' + esc(s.interest_text || "جرعة عامة")
          + " — " + (s.frequency === "weekly" ? "أسبوعي" : "يومي")
          + " " + esc(String(s.schedule_time || "09:00").slice(0, 5))
          + " (" + esc(s.timezone || "Africa/Cairo") + ") — " + state + '</span>'
          + '<span class="sub-actions">'
          + '<button type="button" data-sub-action="pause" data-id="' + esc(s.id) + '">إيقاف مؤقت</button>'
          + '<button type="button" data-sub-action="resume" data-id="' + esc(s.id) + '">استئناف</button>'
          + '<button type="button" data-sub-action="cancel" data-id="' + esc(s.id) + '">إلغاء</button>'
          + "</span></div>";
      }).join("");
      box.querySelectorAll("[data-sub-action]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          apiCall("/api/subscriptions?action=" + btn.getAttribute("data-sub-action"),
            "POST", { id: btn.getAttribute("data-id") }).then(function (r) {
            tgNote(r.ok ? "تم — وهيوصلك تأكيد على Telegram لو حسابك مربوط."
              : "⚠️ " + (r.error || "فشل الإجراء"));
            refreshSubs();
          });
        });
      });
    }).catch(function () { /* الخادم غير متاح محليًا */ });
  }
  function initTelegram() {
    var linkBtn = byId("tgLink");
    if (!linkBtn) return;
    apiCall("/api/telegram?action=status").then(function (j) {
      if (j.ok && j.connection && j.connection.is_active) {
        tgNote("✅ Telegram مربوط" + (j.connection.telegram_username
          ? " (@" + j.connection.telegram_username + ")" : "") + " — الجرعات هتوصلك حسب اشتراكك.");
      } else if (j.ok && !j.configured) {
        tgNote("Telegram لسه مش مهيأ على الخادم (TELEGRAM_BOT_TOKEN / TELEGRAM_BOT_USERNAME).");
      }
    }).catch(function () { /* تجاهل */ });
    refreshSubs();
    linkBtn.addEventListener("click", function () {
      apiCall("/api/telegram?action=link-code", "POST", {}).then(function (j) {
        if (!j.ok) { tgNote("⚠️ " + (j.error || "فشل إنشاء رمز الربط")); return; }
        tgNote("رمز الربط: " + j.code + " — " + j.instructions);
        window.open(j.botUrl, "_blank");
      }).catch(function () { tgNote("⚠️ تعذّر الوصول للخادم."); });
    });
    byId("tgTest").addEventListener("click", function () {
      apiCall("/api/telegram?action=test", "POST", {}).then(function (j) {
        tgNote(j.ok ? "🧪 اتبعتت رسالة اختبار — شوف Telegram."
          : "⚠️ " + (j.error || "فشل الإرسال"));
      });
    });
    byId("tgUnlink").addEventListener("click", function () {
      apiCall("/api/telegram?action=unlink", "POST", {}).then(function (j) {
        tgNote(j.ok ? "تم فك ربط Telegram." : "⚠️ " + (j.error || "فشل فك الربط"));
      });
    });
    byId("subFreq").addEventListener("change", function () {
      byId("subDays").hidden = this.value !== "days";
    });
    byId("subForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var freq = byId("subFreq").value;
      var days = Array.prototype.slice
        .call(byId("subDays").querySelectorAll("input:checked"))
        .map(function (i) { return parseInt(i.value, 10); });
      var qs = byId("subQuietStart").value, qe = byId("subQuietEnd").value;
      apiCall("/api/subscriptions", "POST", {
        interestText: byId("subInterest").value.trim() || null,
        frequency: freq === "weekly" ? "weekly" : "daily",
        daysOfWeek: freq === "days" ? days : null,
        hour: parseInt(byId("subHour").value, 10),
        timezone: "Africa/Cairo",
        quietStartHour: qs === "" ? null : parseInt(qs, 10),
        quietEndHour: qe === "" ? null : parseInt(qe, 10),
        weeklySummary: byId("subWeeklySummary").checked
      }).then(function (j) {
        tgNote(j.ok
          ? "✅ تم إنشاء الاشتراك." + (j.note ? " " + j.note : " وهيوصلك تأكيد على Telegram.")
          : "⚠️ " + (j.error || "فشل إنشاء الاشتراك"));
        refreshSubs();
      }).catch(function () { tgNote("⚠️ تعذّر الوصول للخادم."); });
    });
  }

  fetch("data/manara_v1.1.json").then(function (r) {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).then(function (d) { DATA = d; }).catch(function (e) {
    addMsg("تعذّر تحميل بيانات الحصر (" + e.message + "). افتح التطبيق من خادم محلي (مثال: python3 -m http.server) أو من النشر على Vercel — الفتح المباشر من ملف file:// بيمنع تحميل الـJSON.", "error");
  });
}
