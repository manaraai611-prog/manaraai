-- =====================================================================
-- مَنارة | MANARA AI — مخطط قاعدة بيانات Supabase (المرحلة الثانية)
-- =====================================================================
-- الغرض: إنشاء بنية قاعدة البيانات فقط (جداول + قيود + فهارس + RLS
-- + سياسات + دوال آمنة). الجداول تُنشأ فارغة تمامًا.
--
-- مصدر بيانات القنوات عند الاستيراد (خطوة لاحقة منفصلة، لم تُنفَّذ هنا):
--   الملف المجمّد «منارة_الملف_النظيف_النهائي.csv» — إعادة إصدار
--   2026-12-07: 1000 صف إجمالي = 958 قناة أساسية فريدة + 42 صفًا
--   مكررًا معلّمًا ومحفوظًا (لا يُحذف أي سجل).
--   الرقم 952 الوارد في طلب المرحلة هو رقم المسودة غير المفسَّر ولا
--   يطابق الملف؛ الاستيراد يتم من الملف كما هو، لا من الرقم.
--
-- لا توجد في هذا الملف أي مفاتيح أو أسرار أو بيانات قنوات تجريبية.
-- المفاتيح تُضبط كمتغيرات بيئة فقط (انظر التعليق الختامي آخر الملف).
--
-- التنفيذ: Supabase Dashboard ← SQL Editor ← لصق الملف كاملًا ← Run.
-- الترتيب: Extensions ← الجداول ← القيود والفهارس والمشغّلات ←
--          تفعيل RLS ← السياسات ← الدوال الآمنة.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Extensions
-- ---------------------------------------------------------------------
create extension if not exists "pgcrypto";  -- gen_random_uuid()
create extension if not exists "pg_trgm";   -- بحث نصي سريع (خادم فقط)

-- ---------------------------------------------------------------------
-- دالة مساعدة عامة: تحديث updated_at تلقائيًا (تُستخدم في المشغّلات)
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 2) الجداول
-- ---------------------------------------------------------------------

-- ===== categories: المجالات (16) والتخصصات — شجرة بمستويين =====
-- المستوى الأول: مجال (parent_id فارغ). المستوى الثاني: تخصص وابنه مجال.
-- العدد الفعلي للمجالات/التخصصات يأتي من الاستيراد، ولا يفرض المخطط
-- عددًا ثابتًا؛ channel_count_cached قيمة مخزّنة تُحدَّث عند الاستيراد.
create table public.categories (
  id                   uuid primary key default gen_random_uuid(),
  parent_id            uuid references public.categories (id) on delete restrict,
  level                text not null check (level in ('field', 'specialty')),
  name_ar              text not null,
  name_en              text,
  slug                 text,
  channel_count_cached integer not null default 0 check (channel_count_cached >= 0),
  sort_order           integer not null default 0,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint categories_level_parent_chk check (
    (level = 'field' and parent_id is null)
    or (level = 'specialty' and parent_id is not null)
  )
);

-- ===== users: ملفات المستخدمين — مرتبطة بـ Supabase Auth =====
-- الصف يُنشأ لكل حساب في auth.users (مشغّل handle_new_user آخر الملف).
-- role: 'user' عادي | 'admin' إدارة داخلية (واجهة إدارية منفصلة).
create table public.users (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text,
  display_name text,
  role         text not null default 'user' check (role in ('user', 'admin')),
  locale       text not null default 'ar',
  timezone     text,
  avatar_url   text,
  preferences  jsonb not null default '{}'::jsonb,
  last_seen_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ===== channels: بيانات القنوات — مصدر داخلي فقط =====
-- تطابق أعمدة الملف المجمّد الـ44. لكل قيمة «أصلية» عمود يحفظها كما هي
-- (لاحقة _raw) بجانب القيمة الموحّدة/الرقمية، وعمود raw_row يحفظ الصف
-- الأصلي كاملًا كما ورد في الملف — لا تُفقد أي قيمة أصلية.
-- العلاقة: قناة ← تخصص (specialty_category_id) ← مجال (فئة أب)،
-- والمجال الموحد محفوظ أيضًا مباشرة (field_category_id).
create table public.channels (
  id                        uuid primary key default gen_random_uuid(),

  -- الهوية والمصدر
  source_row_no             integer not null unique check (source_row_no > 0), -- عمود «م»
  source_file               text not null default 'منارة_الملف_النظيف_النهائي.csv',
  source_reissue_date       date not null default date '2026-12-07',
  raw_row                   jsonb not null default '{}'::jsonb, -- الصف الأصلي كاملًا

  -- الاسم والمقبض والمنصة (أعمدة 2–4)
  handle_raw                text,  -- اسم المستخدم
  channel_name              text not null, -- اسم القناة الرسمي
  platform                  text,  -- المنصة

  -- التصنيف كما ورد أصلًا (أعمدة 5–6، 28–31)
  primary_field_original    text,  -- المجال الرئيسي (الصيغة الأصلية)
  sub_specialty_original    text,  -- التخصص الفرعي
  unified_field_raw         text,  -- المجال الموحد (نص كما في الملف)
  secondary_field_name      text,  -- مجال ثانوي (من صيغة الحصر الأصلية)
  specialty_raw             text,  -- التخصص (نص كما في الملف)
  detailed_specialty        text,  -- التخصص التفصيلي (معلومة إضافية)

  -- التصنيف المربوط بجدول categories
  field_category_id         uuid references public.categories (id) on delete restrict,
  specialty_category_id     uuid references public.categories (id) on delete restrict,
  secondary_field_category_id uuid references public.categories (id) on delete set null,

  -- المحتوى (أعمدة 7–9)
  description               text,  -- وصف المحتوى
  target_audience           text,  -- الفئة المستهدفة
  content_type              text,  -- نوع المحتوى

  -- أطوال الفيديو بالدقائق (أعمدة 10–12)
  video_length_avg_raw      text,  -- متوسط طول الفيديو (أصلي)
  video_length_avg_minutes  numeric(8, 2),
  video_length_min_minutes  numeric(8, 2),
  video_length_max_minutes  numeric(8, 2),

  -- المتابعون والمنشورات: قيمة أصلية + رقم موحّد + تاريخ رصد (13–20)
  followers_raw             text,
  followers_count           bigint check (followers_count is null or followers_count >= 0),
  followers_observed_raw    text,
  followers_observed_at     date,
  posts_raw                 text,
  posts_count               bigint check (posts_count is null or posts_count >= 0),
  posts_observed_raw        text,
  posts_observed_at         date,

  -- الروابط (أعمدة 21–27)
  youtube_url               text,  -- رابط YouTube (موحد)
  youtube_channel_id        text,  -- معرّف القناة UC… عند توفره
  youtube_handle            text,
  other_platforms_raw       text,  -- منصات أخرى (أصلي)
  instagram_url             text,
  facebook_url              text,
  twitter_url               text,  -- رابط Twitter / X (موحد)
  tiktok_url                text,
  other_links               text,  -- روابط أخرى

  -- المرحلة وجامعي والمنصات (أعمدة 32–38)
  stage                     text,  -- المرحلة
  university_mentioned_raw  text,  -- جامعي (مذكور) كما ورد: نعم/لا
  university_mentioned      boolean,
  has_instagram             boolean,
  has_facebook              boolean,
  has_tiktok                boolean,
  has_x_twitter             boolean,
  has_other_platforms       boolean,
  other_platforms_count     integer check (other_platforms_count is null or other_platforms_count >= 0),

  -- التكرار والتحقق والمراجعة (أعمدة 39–44)
  duplicate_group_no        integer, -- مجموعة التكرار
  row_status                text not null default 'primary'
                              check (row_status in ('primary', 'duplicate')), -- أساسي/مكرر
  is_primary                boolean generated always as (row_status = 'primary') stored,
  needs_verification_raw    text,  -- للتحقق كما ورد
  needs_verification        boolean not null default false,
  note                      text,  -- ملاحظة
  review_status             text,  -- حالة المراجعة
  classification_source     text,  -- مصدر التصنيف

  -- مؤشر القيمة المعرفية v1.1 (من ملف المؤشر المنفصل، اختياري)
  value_index_score         numeric(6, 2),
  value_index_components    jsonb,
  value_index_version       text,

  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  updated_by                uuid references public.users (id) on delete set null,

  constraint channels_video_length_range_chk check (
    video_length_min_minutes is null or video_length_max_minutes is null
    or video_length_min_minutes <= video_length_max_minutes
  )
);

-- ===== channel_data_history: سجل تتبّع تعديلات بيانات القنوات =====
-- لقطة كاملة قبل أي تعديل (snapshot_before) + القيم القديمة والجديدة
-- للحقول المتغيرة فقط + الوقت + مصدر التعديل ومن قام به.
-- يُكتب تلقائيًا بمشغّل log_channel_changes (أسفل) — لا كتابة يدوية.
create table public.channel_data_history (
  id              uuid primary key default gen_random_uuid(),
  channel_id      uuid not null references public.channels (id) on delete restrict,
  snapshot_before jsonb not null,           -- صف القناة كاملًا قبل التعديل
  old_values      jsonb not null default '{}'::jsonb,
  new_values      jsonb not null default '{}'::jsonb,
  changed_fields  text[] not null default '{}',
  change_source   text not null default 'manual_edit' check (change_source in (
                    'initial_import', 'manual_edit', 'youtube_api_refresh',
                    'classification_move', 'system', 'other')),
  changed_by      uuid references public.users (id) on delete set null,
  change_note     text,
  created_at      timestamptz not null default now()
);

-- ===== conversations: محادثات المستخدم مع الوكيل =====
create table public.conversations (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.users (id) on delete cascade,
  title           text,
  mode            text not null default 'explore'
                    check (mode in ('explore', 'studio')),
  model_provider  text,  -- gemini | groq (اختيار المستخدم في الواجهة)
  status          text not null default 'active'
                    check (status in ('active', 'archived')),
  context         jsonb not null default '{}'::jsonb, -- سياق الحوار المحفوظ
  last_message_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ===== messages: رسائل المحادثات =====
-- metadata تحمل بطاقات القنوات المعروضة والمصادر دون نسخ قاعدة البيانات.
create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.users (id) on delete cascade,
  role            text not null check (role in ('user', 'assistant', 'system', 'tool')),
  content         text not null,
  content_format  text not null default 'text' check (content_format in ('text', 'markdown')),
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

-- ===== subscriptions: اشتراكات الجرعات واهتمامات المستخدم =====
-- اشتراك في مجال/تخصص أو قناة أو اهتمام حر، بقناة توصيل وموعد مجدول.
create table public.subscriptions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.users (id) on delete cascade,
  category_id      uuid references public.categories (id) on delete set null,
  channel_id       uuid references public.channels (id) on delete set null,
  interest_text    text,
  frequency        text not null default 'daily'
                     check (frequency in ('daily', 'weekly')),
  delivery_channel text not null default 'in_app'
                     check (delivery_channel in ('in_app', 'telegram', 'email')),
  schedule_time    time,
  timezone         text not null default 'Africa/Cairo',
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint subscriptions_target_chk check (
    category_id is not null or channel_id is not null or interest_text is not null
  )
);

-- ===== telegram_connections: ربط حسابات Telegram =====
-- لا يُحفظ أي توكن بوت هنا؛ التوكن متغير بيئة خادمي فقط.
create table public.telegram_connections (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null unique references public.users (id) on delete cascade,
  telegram_chat_id  text not null unique,
  telegram_username text,
  is_verified       boolean not null default false,
  is_active         boolean not null default true,
  connected_at      timestamptz,
  disconnected_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- ===== delivery_history: سجل الجرعات/الإشعارات المرسلة =====
create table public.delivery_history (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.users (id) on delete cascade,
  subscription_id uuid references public.subscriptions (id) on delete set null,
  channel_id      uuid references public.channels (id) on delete set null,
  delivery_channel text not null check (delivery_channel in ('in_app', 'telegram', 'email')),
  status          text not null default 'pending'
                    check (status in ('pending', 'sent', 'failed', 'skipped')),
  scheduled_for   timestamptz,
  sent_at         timestamptz,
  error_message   text,
  payload_summary jsonb not null default '{}'::jsonb, -- ملخص فقط، لا نسخة كاملة
  created_at      timestamptz not null default now()
);

-- ===== demand_signals: طلبات المستخدمين غير المُجابة (إشارات الطلب) =====
-- نظير «سجل_الطلب.csv»: كل طلب لم يجد إجابة كافية في الحصر يُسجَّل هنا
-- ليوجّه صنّاع المحتوى لاحقًا (الحلقة المغلقة).
create table public.demand_signals (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid references public.users (id) on delete set null,
  conversation_id      uuid references public.conversations (id) on delete set null,
  query_text           text not null, -- نص الطلب كما كتبه المستخدم
  reason               text not null default 'insufficient_results' check (reason in (
                         'no_results', 'insufficient_results', 'out_of_scope', 'other')),
  matched_channel_count integer check (matched_channel_count is null or matched_channel_count >= 0),
  status               text not null default 'open'
                         check (status in ('open', 'reviewed', 'fulfilled', 'dismissed')),
  metadata             jsonb not null default '{}'::jsonb,
  resolved_at          timestamptz,
  resolved_by          uuid references public.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ===== saved_ideas: أفكار صنّاع المحتوى المحفوظة (الاستوديو) =====
create table public.saved_ideas (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.users (id) on delete cascade,
  title            text not null,
  idea_text        text,
  category_id      uuid references public.categories (id) on delete set null,
  target_audience  text,
  stage            text, -- مرحلة المحتوى المقترحة
  council_feedback jsonb not null default '{}'::jsonb, -- مخرجات مجلس الوكلاء
  status           text not null default 'draft'
                     check (status in ('draft', 'in_progress', 'published', 'archived')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ===== saved_channels: قنوات يحفظها المستخدم (إضافة لازمة لبند =====
-- «حفظ القنوات التي يحفظها المستخدم» — تُحفظ الإشارة فقط، وتُعرض
-- بيانات القناة للمستخدم عبر الدالة الآمنة آخر الملف، لا بنسخها هنا.)
create table public.saved_channels (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.users (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete restrict,
  note       text,
  created_at timestamptz not null default now(),
  constraint saved_channels_user_channel_uq unique (user_id, channel_id)
);

-- ---------------------------------------------------------------------
-- 3) القيود الفريدة والفهارس
-- ---------------------------------------------------------------------
-- categories: اسم المجال فريد، واسم التخصص فريد داخل مجاله.
create unique index uq_categories_field_name
  on public.categories (name_ar) where parent_id is null;
create unique index uq_categories_specialty_name
  on public.categories (parent_id, name_ar) where parent_id is not null;
create index idx_categories_parent on public.categories (parent_id);

-- channels — منع التكرار:
-- قيد فريد على رابط يوتيوب الموحّد (وعلى معرّف القناة عند توفره)
-- للصفوف «الأساسية» فقط؛ الصفوف المكررة المعلّمة أصلًا في الملف
-- مستثناة عمدًا لأنها محفوظة كما هي ولا تُحذف.
create unique index uq_channels_youtube_url_primary
  on public.channels (youtube_url)
  where row_status = 'primary' and youtube_url is not null and btrim(youtube_url) <> '';
create unique index uq_channels_youtube_id_primary
  on public.channels (youtube_channel_id)
  where row_status = 'primary' and youtube_channel_id is not null and btrim(youtube_channel_id) <> '';
create unique index uq_channels_youtube_handle_primary
  on public.channels (youtube_handle)
  where row_status = 'primary' and youtube_handle is not null and btrim(youtube_handle) <> '';

create index idx_channels_field     on public.channels (field_category_id);
create index idx_channels_specialty on public.channels (specialty_category_id);
create index idx_channels_status    on public.channels (row_status);
create index idx_channels_dup_group on public.channels (duplicate_group_no)
  where duplicate_group_no is not null;
create index idx_channels_followers on public.channels (followers_count desc);
create index idx_channels_name_trgm on public.channels using gin (channel_name gin_trgm_ops);

-- channel_data_history / محادثات / رسائل / اشتراكات / توصيل / طلبات
create index idx_history_channel_time on public.channel_data_history (channel_id, created_at desc);
create index idx_conversations_user   on public.conversations (user_id, updated_at desc);
create index idx_messages_conversation on public.messages (conversation_id, created_at);
create index idx_messages_user        on public.messages (user_id);
create index idx_subscriptions_user   on public.subscriptions (user_id, is_active);
create index idx_delivery_user_time   on public.delivery_history (user_id, created_at desc);
create index idx_delivery_due         on public.delivery_history (status, scheduled_for)
  where status = 'pending';
create index idx_demand_status        on public.demand_signals (status, created_at desc);
create index idx_demand_user          on public.demand_signals (user_id);
create index idx_saved_ideas_user     on public.saved_ideas (user_id, updated_at desc);
create index idx_saved_channels_user  on public.saved_channels (user_id);

-- ---------------------------------------------------------------------
-- 4) المشغّلات: updated_at + حماية الدور + سجل تاريخ القنوات
-- ---------------------------------------------------------------------
create trigger trg_categories_updated    before update on public.categories
  for each row execute function public.set_updated_at();
create trigger trg_users_updated         before update on public.users
  for each row execute function public.set_updated_at();
create trigger trg_channels_updated      before update on public.channels
  for each row execute function public.set_updated_at();
create trigger trg_conversations_updated before update on public.conversations
  for each row execute function public.set_updated_at();
create trigger trg_subscriptions_updated before update on public.subscriptions
  for each row execute function public.set_updated_at();
create trigger trg_telegram_updated      before update on public.telegram_connections
  for each row execute function public.set_updated_at();
create trigger trg_demand_updated        before update on public.demand_signals
  for each row execute function public.set_updated_at();
create trigger trg_saved_ideas_updated   before update on public.saved_ideas
  for each row execute function public.set_updated_at();

-- حماية الدور: لا يستطيع مستخدم عادي ترقية نفسه إلى admin.
-- التغيير مسموح للإدارة فقط أو لدور الخدمة (service_role) خادميًا.
create or replace function public.guard_user_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role
     and coalesce(auth.role(), '') <> 'service_role'
     and not exists (
       select 1 from public.users u
       where u.id = auth.uid() and u.role = 'admin'
     ) then
    raise exception 'role change is restricted to admins';
  end if;
  return new;
end;
$$;

create trigger trg_users_guard_role before update on public.users
  for each row execute function public.guard_user_role_change();

-- سجل التاريخ: عند أي تحديث لصف قناة، تُحفظ لقطة كاملة قبل التعديل
-- + الحقول المتغيرة بقيمها القديمة والجديدة. الدالة SECURITY DEFINER
-- حتى تنجح الكتابة في جدول التاريخ المقفل أمام العملاء (انظر RLS).
-- مصدر التعديل يُقرأ من إعداد جلسة اختياري app.change_source تضبطه
-- طبقة الخادم قبل التحديث (مثل youtube_api_refresh)؛ الافتراضي يدوي.
create or replace function public.log_channel_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_key text;
  v_old_diff jsonb := '{}'::jsonb;
  v_new_diff jsonb := '{}'::jsonb;
  v_fields text[] := '{}';
begin
  for v_key in select jsonb_object_keys(v_new) loop
    if v_old -> v_key is distinct from v_new -> v_key then
      v_fields   := array_append(v_fields, v_key);
      v_old_diff := v_old_diff || jsonb_build_object(v_key, v_old -> v_key);
      v_new_diff := v_new_diff || jsonb_build_object(v_key, v_new -> v_key);
    end if;
  end loop;
  if array_length(v_fields, 1) is null then
    return new; -- لا تغيير فعلي
  end if;
  insert into public.channel_data_history (
    channel_id, snapshot_before, old_values, new_values,
    changed_fields, change_source, changed_by)
  values (
    old.id, v_old, v_old_diff, v_new_diff, v_fields,
    coalesce(nullif(current_setting('app.change_source', true), ''),
             'manual_edit'),
    auth.uid());
  return new;
end;
$$;

create trigger trg_channels_log_history after update on public.channels
  for each row execute function public.log_channel_changes();

-- منع حذف صفوف القنوات نهائيًا (الحفاظ على كل سجل أصلي):
-- لا توجد سياسة حذف أصلًا، وهذا المشغّل طبقة حماية إضافية حتى
-- أمام أي سياسة مستقبلية خاطئة. الحذف الفعلي — إن لزم — يكون
-- بقرار موثّق خارج هذا المخطط.
create or replace function public.block_channel_delete()
returns trigger
language plpgsql
as $$
begin
  raise exception 'channels are never deleted (frozen inventory preservation)';
  return null;
end;
$$;

create trigger trg_channels_block_delete before delete on public.channels
  for each row execute function public.block_channel_delete();

-- ---------------------------------------------------------------------
-- 5) تفعيل Row Level Security على كل الجداول (الـ11 المطلوبة + الإضافة)
-- ---------------------------------------------------------------------
alter table public.categories           enable row level security;
alter table public.users                enable row level security;
alter table public.channels             enable row level security;
alter table public.channel_data_history enable row level security;
alter table public.conversations        enable row level security;
alter table public.messages             enable row level security;
alter table public.subscriptions        enable row level security;
alter table public.telegram_connections enable row level security;
alter table public.delivery_history     enable row level security;
alter table public.demand_signals       enable row level security;
alter table public.saved_ideas          enable row level security;
alter table public.saved_channels       enable row level security;

-- صلاحيات الجداول (تُقرأ مع السياسات أسفل — الاثنان معًا يحددان الوصول):
-- * anon: لا وصول مباشر لأي جدول (كل القراءات عبر دوال آمنة أو Auth).
-- * authenticated: صلاحيات تشغيلية على جداول المستخدمين فقط، وRLS
--   يحصرها في صفوفه؛ وقراءة categories؛ ولا وصول مباشر لـ channels.
-- * service_role: خادمي فقط (يتجاوز RLS بتصميم Supabase) — مفتاحه لا
--   يدخل المتصفح أبدًا، ويُستخدم في دوال Vercel الخادمية فقط.
revoke all on all tables in schema public from anon;
revoke all on public.channels, public.channel_data_history from authenticated;
grant select on public.categories to authenticated;
grant select, insert, update on public.users to authenticated;
grant select, insert, update, delete on public.conversations,
  public.messages, public.subscriptions, public.telegram_connections,
  public.saved_ideas, public.saved_channels to authenticated;
grant select on public.delivery_history to authenticated;
grant insert, select on public.demand_signals to authenticated;
grant update on public.demand_signals to authenticated;
grant all on all tables in schema public to service_role;

-- دالة مساعدة للسياسات: هل المستخدم الحالي إداري؟
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.users u
    where u.id = auth.uid() and u.role = 'admin'
  );
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6) السياسات (Policies) — تعليق قبل كل سياسة يوضح قصدها
-- ---------------------------------------------------------------------
-- categories: أي مستخدم مسجّل يقرأ المجالات والتخصصات (تصنيفات فقط،
-- لا بيانات قنوات). التعديل للإدارة فقط. anon بلا وصول.
create policy categories_read_authenticated on public.categories
  for select to authenticated using (true);
create policy categories_admin_write on public.categories
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- users: كل مستخدم يرى ملفه ويحدّثه فقط، وينشئ ملفه بمعرّفه هو.
-- لا حذف من العميل. ترقية الدور محمية بمشغّل guard_user_role_change.
create policy users_select_own on public.users
  for select to authenticated using (id = auth.uid());
create policy users_insert_own on public.users
  for insert to authenticated with check (id = auth.uid() and role = 'user');
create policy users_update_own on public.users
  for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy users_admin_read on public.users
  for select to authenticated using (public.is_admin());

-- channels: مصدر داخلي — لا سياسة قراءة/كتابة لأي مستخدم عادي إطلاقًا،
-- ولا أي سياسة لدور anon. القراءة للمستخدمين تتم فقط عبر الدالة
-- الآمنة manara_get_channel_cards (القسم 7) التي تُرجع حقولًا محددة
-- لقنوات محددة بالمعرّف. السياسات هنا للإدارة الداخلية فقط
-- (الواجهة الإدارية المنفصلة)، ولا توجد سياسة حذف عمدًا.
create policy channels_admin_select on public.channels
  for select to authenticated using (public.is_admin());
create policy channels_admin_insert on public.channels
  for insert to authenticated with check (public.is_admin());
create policy channels_admin_update on public.channels
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- channel_data_history: سجل تدقيق — قراءة للإدارة فقط، ولا كتابة من
-- أي عميل؛ الكتابة حصرًا عبر مشغّل log_channel_changes.
create policy history_admin_select on public.channel_data_history
  for select to authenticated using (public.is_admin());

-- جداول المستخدمين: سياسة مالك فقط (owner-only) بنمط موحّد —
-- auth.uid() = user_id في القراءة والكتابة، فلا يصل مستخدم إطلاقًا
-- إلى بيانات مستخدم آخر.
create policy conversations_owner_all on public.conversations
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy messages_owner_all on public.messages
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy subscriptions_owner_all on public.subscriptions
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy telegram_owner_all on public.telegram_connections
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy saved_ideas_owner_all on public.saved_ideas
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy saved_channels_owner_all on public.saved_channels
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- delivery_history: المستخدم يقرأ سجل توصيله فقط؛ الكتابة حصرًا من
-- الخادم (service_role) عند الإرسال الفعلي — لا سياسة كتابة للعميل.
create policy delivery_owner_select on public.delivery_history
  for select to authenticated using (user_id = auth.uid());
create policy delivery_admin_select on public.delivery_history
  for select to authenticated using (public.is_admin());

-- demand_signals: المستخدم ينشئ طلباته ويقرأها ويحدّث نصّها؛ الإدارة
-- تقرأ الكل لفرز إشارات الطلب وتوجيه الصنّاع، وتحدّث حالة المعالجة.
create policy demand_insert_own on public.demand_signals
  for insert to authenticated with check (user_id = auth.uid());
create policy demand_select_own on public.demand_signals
  for select to authenticated using (user_id = auth.uid());
create policy demand_update_own on public.demand_signals
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy demand_admin_select on public.demand_signals
  for select to authenticated using (public.is_admin());
create policy demand_admin_update on public.demand_signals
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- 7) الدوال الآمنة (SECURITY DEFINER)
-- ---------------------------------------------------------------------
-- إنشاء ملف المستخدم تلقائيًا عند التسجيل في Supabase Auth.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.users (id, email, display_name)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data ->> 'display_name', null))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger trg_on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- بطاقات قنوات آمنة — الطريق الوحيد لقراءة أي بيانات قناة من الواجهة:
-- * تُستدعى بمعرّفات قنوات محددة فقط (1–20 قناة في النداء الواحد)،
--   فلا يمكن تعداد قاعدة البيانات أو سحبها كاملة عبرها.
-- * تُرجع حقول العرض النهائية فقط: الاسم والرابط والمجال والتخصص
--   وعدد المتابعين وتاريخ رصده — لا وصفًا كاملًا ولا أي حقول داخلية.
-- * الصفوف الأساسية فقط. سبب الترشيح لا يُخزَّن في channels؛ يأتي من
--   طبقة الوكيل في metadata الرسالة، والدالة تُرجع بيانات البطاقة فقط.
create or replace function public.manara_get_channel_cards(p_channel_ids uuid[])
returns table (
  channel_id            uuid,
  source_row_no         integer,
  channel_name          text,
  youtube_url           text,
  field_name            text,
  specialty_name        text,
  followers_count       bigint,
  followers_observed_at date
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_channel_ids is null
     or array_length(p_channel_ids, 1) is null
     or array_length(p_channel_ids, 1) > 20 then
    raise exception 'channel cards require 1 to 20 explicit channel ids';
  end if;
  return query
    select c.id, c.source_row_no, c.channel_name, c.youtube_url,
           f.name_ar, s.name_ar, c.followers_count, c.followers_observed_at
    from public.channels c
    left join public.categories f on f.id = c.field_category_id
    left join public.categories s on s.id = c.specialty_category_id
    where c.id = any (p_channel_ids) and c.row_status = 'primary';
end;
$$;
revoke execute on function public.manara_get_channel_cards(uuid[]) from public;
grant execute on function public.manara_get_channel_cards(uuid[])
  to anon, authenticated, service_role;

-- نفس البطاقات لكن بالمفتاح الداخلي المعروف للوكيل: رقم الصف (م).
-- نفس الحد الأقصى (20) ونفس الحقول — لا وضع «قائمة الكل» إطلاقًا.
create or replace function public.manara_get_channels_by_rows(p_row_numbers integer[])
returns table (
  channel_id            uuid,
  source_row_no         integer,
  channel_name          text,
  youtube_url           text,
  field_name            text,
  specialty_name        text,
  followers_count       bigint,
  followers_observed_at date
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_row_numbers is null
     or array_length(p_row_numbers, 1) is null
     or array_length(p_row_numbers, 1) > 20 then
    raise exception 'channel cards require 1 to 20 explicit row numbers';
  end if;
  return query
    select c.id, c.source_row_no, c.channel_name, c.youtube_url,
           f.name_ar, s.name_ar, c.followers_count, c.followers_observed_at
    from public.channels c
    left join public.categories f on f.id = c.field_category_id
    left join public.categories s on s.id = c.specialty_category_id
    where c.source_row_no = any (p_row_numbers) and c.row_status = 'primary';
end;
$$;
revoke execute on function public.manara_get_channels_by_rows(integer[]) from public;
grant execute on function public.manara_get_channels_by_rows(integer[])
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 8) تعليقات توثيقية على الجداول
-- ---------------------------------------------------------------------
comment on table public.categories is
  'المجالات والتخصصات (شجرة مستويين: مجال ← تخصص). تُملأ من الملف المجمّد عند الاستيراد.';
comment on table public.users is
  'ملفات المستخدمين المرتبطة بـ auth.users. role=admin للواجهة الإدارية الداخلية فقط.';
comment on table public.channels is
  'بيانات القنوات — مصدر داخلي فقط. لا وصول مباشر من العملاء؛ القراءة عبر manara_get_channel_cards فقط. 1000 صف عند الاستيراد (958 أساسي + 42 مكرر معلّم) ولا يُحذف أي صف.';
comment on table public.channel_data_history is
  'لقطات ما قبل التعديل وقيم قديمة/جديدة لكل تغيير على channels — تُكتب بمشغّل آلي فقط.';
comment on table public.conversations is 'محادثات المستخدم مع الوكيل (وضعا الاستكشاف والاستوديو).';
comment on table public.messages is 'رسائل المحادثات؛ metadata تحمل بطاقات القنوات المعروضة ومصادرها.';
comment on table public.subscriptions is 'اشتراكات الجرعات واهتمامات المستخدم ومواعيد التوصيل.';
comment on table public.telegram_connections is 'ربط حسابات Telegram بحسابات المنصة (بلا أي توكنات).';
comment on table public.delivery_history is 'سجل الجرعات والإشعارات المرسلة فعليًا وحالاتها.';
comment on table public.demand_signals is 'طلبات بلا إجابة كافية في الحصر — إشارات طلب توجّه صنّاع المحتوى.';
comment on table public.saved_ideas is 'أفكار قنوات/محتوى محفوظة لصنّاع المحتوى مع مخرجات مجلس الوكلاء.';
comment on table public.saved_channels is 'إشارات القنوات التي حفظها المستخدم (إضافة لبند حفظ القنوات).';

-- =====================================================================
-- نهاية المخطط — ملاحظات تنفيذ وتشغيل (لا تُنفَّذ كأوامر)
-- =====================================================================
-- 1) متغيرات البيئة المطلوبة (أسماء فقط — القيم في Vercel فقط):
--    SUPABASE_URL                : رابط المشروع (عام).
--    SUPABASE_ANON_KEY           : مفتاح anon — الوحيد المسموح في المتصفح.
--    SUPABASE_SERVICE_ROLE_KEY   : سري — دوال خادمية فقط (api/*)،
--                                  ممنوع في المتصفح أو الكود أو الريبو.
--    لا يوجد أيٌّ منها مضبوطًا حاليًا في مشروع agent-web، ولم تُطلب
--    أو تُستخدم أي قيم في إعداد هذا الملف.
--
-- 2) الاستيراد (خطوة تالية منفصلة لم تُنفَّذ): سكربت خادمي بمفتاح
--    service_role يقرأ الملف المجمّد كما هو (1000 صف)، يبني صفوف
--    categories من «المجال الموحد» و«التخصص»، يربط كل قناة بتخصصها
--    ومجالها، يملأ raw_row بالصف الأصلي كاملًا، ويعتمد على القيود
--    الفريدة الجزئية لمنع تكرار الصفوف الأساسية مع حفظ المكررة
--    المعلّمة. لا تُعرض القاعدة كاملة في أي واجهة مستخدم.
--
-- 3) طبقة الواجهة المقترحة (لم تُنفَّذ بعد): عميل Supabase في دوال
--    Vercel الخادمية + supabase-js بالمفتاح anon في المتصفح لجلسات
--    المستخدم وجداوله الخاصة فقط، وبطاقات القنوات عبر الدالتين
--    الآمنتَين أعلاه. حفظ المحادثات/الرسائل والاهتمامات والقنوات
--    المحفوظة والأفكار وإشارات الطلب يعمل عبر سياسات المالك أعلاه.
--
-- 4) اختبارات لم تُنفَّذ (تحتاج مشروع Supabase فعليًا وبيانات اعتماد
--    يضبطها مالك المشروع): الاتصال الفعلي، CRUD تجريبي، اختبار RLS
--    بمستخدمَين، حفظ/استرجاع محادثة، والتأكد أن anon لا يقرأ channels.
-- =====================================================================
