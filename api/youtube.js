/* منارة — دالة Vercel serverless للقراءة الحية (read-only).
   تقرأ مفتاح YouTube من متغير البيئة YOUTUBE_API_KEY فقط.
   لا مفتاح في الكود ولا في أي ملف في الريبو. بلا OAuth وبلا أي كتابة.
   الاستخدام: /api/youtube?id=UC...  أو  /api/youtube?handle=اسم_المقبض
   الرد: {ok, channelId, title, subscribers, videoCount, calledAt}
   أو:  {ok:false, error} مع رسالة واضحة لو المفتاح مش مضبوط. */
module.exports = async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  var key = process.env.YOUTUBE_API_KEY;
  if (!key) {
    res.status(503).json({
      ok: false,
      error: "مفتاح YouTube غير مضبوط — ضع YOUTUBE_API_KEY في إعدادات Vercel (Environment Variables) ثم أعد النشر. التطبيق يشتغل من الحصر وحده بدون المفتاح.",
    });
    return;
  }

  var q = req.query || {};
  var id = (q.id || "").toString().trim();
  var handle = (q.handle || "").toString().trim().replace(/^@/, "");
  if (!id && !handle) {
    res.status(400).json({ ok: false, error: "مطلوب معرّف قناة (?id=UC...) أو مقبض (?handle=...)." });
    return;
  }

  var params = new URLSearchParams({
    part: "snippet,statistics",
    key: key,
  });
  if (id) params.set("id", id);
  else params.set("forHandle", handle);

  try {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 15000);
    var r = await fetch("https://www.googleapis.com/youtube/v3/channels?" + params.toString(), {
      signal: controller.signal,
    });
    clearTimeout(timer);
    var j = await r.json();
    if (!r.ok) {
      res.status(502).json({
        ok: false,
        error: "YouTube API رفض الطلب (HTTP " + r.status + "). راجع المفتاح والحصّة اليومية.",
      });
      return;
    }
    var item = (j.items && j.items[0]) || null;
    if (!item) {
      res.status(404).json({ ok: false, error: "القناة مش موجودة في YouTube بهذا المعرّف/المقبض." });
      return;
    }
    res.status(200).json({
      ok: true,
      channelId: item.id || null,
      title: (item.snippet && item.snippet.title) || null,
      subscribers: item.statistics && item.statistics.subscriberCount !== undefined
        ? Number(item.statistics.subscriberCount) : null,
      videoCount: item.statistics && item.statistics.videoCount !== undefined
        ? Number(item.statistics.videoCount) : null,
      calledAt: new Date().toISOString(),
    });
  } catch (e) {
    res.status(502).json({ ok: false, error: "تعذّر الوصول لـ YouTube (مهلة انتظار أو خطأ شبكة)." });
  }
};
