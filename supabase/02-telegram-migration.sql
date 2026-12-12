-- =====================================================================
-- منارة — ترحيل Telegram والاشتراكات (إضافي فقط: لا حذف ولا تعديل بيانات)
-- يُنفَّذ مرة واحدة في Supabase SQL Editor بعد المخطط الأساسي.
-- =====================================================================

-- رموز ربط Telegram: مؤقتة، وحيدة الاستخدام، تُحفظ بصمة SHA-256 فقط
create table if not exists public.telegram_link_codes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.users (id) on delete cascade,
  code_hash   text not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
alter table public.telegram_link_codes enable row level security;
-- بلا سياسات للمستخدمين: الوصول خادمي فقط عبر Service Role.

-- جدولة موسعة للاشتراكات: أيام محددة، ساعات هدوء، إيقاف مؤقت، ملخص أسبوعي
alter table public.subscriptions
  add column if not exists days_of_week   int[],
  add column if not exists quiet_start    time,
  add column if not exists quiet_end      time,
  add column if not exists paused_until   timestamptz,
  add column if not exists weekly_summary boolean not null default false;

-- منع تكرار الرسائل: مفتاح dedupe وحيد لكل رسالة مرسلة
create unique index if not exists delivery_history_dedupe_uq
  on public.delivery_history ((payload_summary ->> 'dedupe_key'))
  where status = 'sent' and payload_summary ->> 'dedupe_key' is not null;

-- =====================================================================
-- الجدولة الحقيقية (كل ساعة) عبر Supabase Cron — اختياري لكنه الموصى به
-- لأن Vercel Hobby يحدّ Cron بيوميًا. قبل التنفيذ:
--   1) فعّل إضافتَي pg_cron وpg_net من Database → Extensions.
--   2) استبدل <PUBLIC_BASE_URL> برابط منصتك و<CRON_SECRET> بسرّ الجدولة
--      نفسه المضبوط في متغيرات بيئة Vercel. لا تضع توكن البوت هنا أبدًا.
-- ثم أزل التعليق عن الكتلة التالية ونفّذها:
--
-- select cron.schedule(
--   'manara-deliveries-hourly',
--   '5 * * * *',
--   $$
--   select net.http_post(
--     url := '<PUBLIC_BASE_URL>/api/deliveries',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-cron-secret', '<CRON_SECRET>'
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );
-- =====================================================================
