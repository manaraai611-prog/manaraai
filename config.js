// GET /api/config — إعدادات عامة آمنة للمتصفح فقط.
// يُرجع عنوان Supabase والمفتاح العام (anon) اللذين صُمما للنشر في الواجهة
// مع حماية RLS. لا يُرجع أبدًا Service Role أو أي مفتاح سري آخر.
export default function handler(req, res) {
  const url = process.env.SUPABASE_URL || "";
  const anonKey = process.env.SUPABASE_ANON_KEY || "";
  return res.status(200).json({
    ok: true,
    supabaseConfigured: Boolean(url && anonKey),
    supabaseUrl: url || null,
    supabaseAnonKey: anonKey || null,
    telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_BOT_USERNAME),
    telegramBotUsername: process.env.TELEGRAM_BOT_USERNAME || null,
  });
}
