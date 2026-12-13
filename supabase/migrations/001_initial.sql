-- IELTS Dictation Lab: append-only sync schema.
-- Apply with the Supabase CLI, then configure VITE_SUPABASE_URL and
-- VITE_SUPABASE_ANON_KEY. Never expose the service-role key to the browser.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  training_timezone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.daily_plans (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  training_date date not null,
  timezone text not null,
  seed text not null,
  word_order jsonb not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  constraint daily_plan_word_order_array check (jsonb_typeof(word_order) = 'array'),
  constraint one_plan_per_user_day unique (user_id, training_date)
);

create table if not exists public.attempt_events (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text references public.daily_plans(id) on delete restrict,
  word_id text not null,
  vocabulary_kind text not null check (vocabulary_kind in ('core', 'reference', 'personal')),
  training_date date,
  phase text not null check (phase in ('daily', 'review', 'personal')),
  is_first_attempt boolean not null default false,
  canonical_slot text,
  answer text not null,
  normalized_answer text not null,
  outcome text not null check (outcome in ('correct', 'incorrect', 'unknown')),
  uncertain boolean not null default false,
  mastered_requested boolean not null default false,
  accepted_variant text,
  elapsed_ms integer not null default 0 check (elapsed_ms >= 0),
  device_id text not null,
  client_created_at timestamptz not null,
  server_created_at timestamptz not null default now(),
  constraint daily_attempt_has_plan check (phase <> 'daily' or plan_id is not null),
  constraint daily_first_has_slot check (
    phase <> 'daily' or not is_first_attempt or canonical_slot is not null
  )
);

-- Exactly one answer is canonical for the first pass of a plan/word. A second
-- device may keep its rejected event in its local audit log, but it cannot
-- double-count on the server.
create unique index if not exists one_canonical_daily_first_attempt
  on public.attempt_events (user_id, plan_id, word_id)
  where phase = 'daily' and is_first_attempt;
create index if not exists attempt_events_user_server_time
  on public.attempt_events (user_id, server_created_at);

create table if not exists public.mastery_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  word_id text not null,
  is_mastered boolean not null,
  version integer not null check (version >= 0),
  last_event_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, word_id)
);

create table if not exists public.mastery_events (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  word_id text not null,
  action text not null check (action in ('mastered', 'restore')),
  expected_version integer not null check (expected_version >= 0),
  resulting_version integer not null default 0 check (resulting_version >= 0),
  device_id text not null,
  client_created_at timestamptz not null,
  server_created_at timestamptz not null default now(),
  constraint one_mastery_version unique (user_id, word_id, resulting_version)
);
create index if not exists mastery_events_user_server_time
  on public.mastery_events (user_id, server_created_at);

create table if not exists public.personal_words (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  term text not null,
  normalized_term text not null,
  ipa text,
  part_of_speech text,
  english_definition text,
  chinese_definition text,
  accepted_variants jsonb not null default '[]'::jsonb,
  notes text,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  version integer not null check (version >= 1),
  constraint personal_variants_array check (jsonb_typeof(accepted_variants) = 'array')
);
create index if not exists personal_words_user_updated
  on public.personal_words (user_id, updated_at);

create table if not exists public.user_settings (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  value jsonb,
  updated_at timestamptz not null,
  constraint one_user_setting_key unique (user_id, key)
);
create index if not exists user_settings_user_updated
  on public.user_settings (user_id, updated_at);

create or replace function public.apply_mastery_event_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  current_version integer;
begin
  -- Let an idempotent retry reach the primary-key constraint without changing
  -- materialized state. The client then confirms the existing id.
  if exists (
    select 1 from public.mastery_events
    where id = new.id and user_id = new.user_id
  ) then
    return new;
  end if;

  if auth.uid() is not null and auth.uid() <> new.user_id then
    raise exception 'Cannot create a mastery event for another user'
      using errcode = '42501';
  end if;

  select version into current_version
  from public.mastery_state
  where user_id = new.user_id and word_id = new.word_id
  for update;
  current_version := coalesce(current_version, 0);

  if new.expected_version <> current_version then
    raise exception 'Mastery version conflict: expected %, current %',
      new.expected_version, current_version
      using errcode = '40001';
  end if;

  new.resulting_version := current_version + 1;
  insert into public.mastery_state (
    user_id, word_id, is_mastered, version, last_event_id, updated_at
  ) values (
    new.user_id,
    new.word_id,
    new.action = 'mastered',
    new.resulting_version,
    new.id,
    now()
  )
  on conflict (user_id, word_id) do update set
    is_mastered = excluded.is_mastered,
    version = excluded.version,
    last_event_id = excluded.last_event_id,
    updated_at = excluded.updated_at;

  return new;
end;
$$;

drop trigger if exists mastery_event_version_trigger on public.mastery_events;
create trigger mastery_event_version_trigger
before insert on public.mastery_events
for each row execute function public.apply_mastery_event_version();

-- Prevent a slow/offline device from replacing a newer personal-word version.
create or replace function public.ignore_stale_personal_word_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.version < old.version
     or (new.version = old.version and new.updated_at <= old.updated_at) then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists personal_word_stale_update_trigger on public.personal_words;
create trigger personal_word_stale_update_trigger
before update on public.personal_words
for each row execute function public.ignore_stale_personal_word_update();

create or replace function public.ignore_stale_setting_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.updated_at <= old.updated_at then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists setting_stale_update_trigger on public.user_settings;
create trigger setting_stale_update_trigger
before update on public.user_settings
for each row execute function public.ignore_stale_setting_update();

create or replace function public.sync_server_time()
returns timestamptz
language sql
stable
set search_path = public
as $$ select now() $$;

alter table public.profiles enable row level security;
alter table public.daily_plans enable row level security;
alter table public.attempt_events enable row level security;
alter table public.mastery_events enable row level security;
alter table public.mastery_state enable row level security;
alter table public.personal_words enable row level security;
alter table public.user_settings enable row level security;

create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = user_id);
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = user_id);
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "daily_plans_select_own" on public.daily_plans
  for select using (auth.uid() = user_id);
create policy "daily_plans_insert_own" on public.daily_plans
  for insert with check (auth.uid() = user_id);
create policy "daily_plans_delete_own" on public.daily_plans
  for delete using (auth.uid() = user_id);

create policy "attempt_events_select_own" on public.attempt_events
  for select using (auth.uid() = user_id);
create policy "attempt_events_insert_own" on public.attempt_events
  for insert with check (auth.uid() = user_id);

create policy "mastery_events_select_own" on public.mastery_events
  for select using (auth.uid() = user_id);
create policy "mastery_events_insert_own" on public.mastery_events
  for insert with check (auth.uid() = user_id);
create policy "mastery_state_select_own" on public.mastery_state
  for select using (auth.uid() = user_id);

create policy "personal_words_select_own" on public.personal_words
  for select using (auth.uid() = user_id);
create policy "personal_words_insert_own" on public.personal_words
  for insert with check (auth.uid() = user_id);
create policy "personal_words_update_own" on public.personal_words
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "personal_words_delete_own" on public.personal_words
  for delete using (auth.uid() = user_id);

create policy "user_settings_select_own" on public.user_settings
  for select using (auth.uid() = user_id);
create policy "user_settings_insert_own" on public.user_settings
  for insert with check (auth.uid() = user_id);
create policy "user_settings_update_own" on public.user_settings
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "user_settings_delete_own" on public.user_settings
  for delete using (auth.uid() = user_id);

grant select, insert, update on public.profiles to authenticated;
grant select, insert, delete on public.daily_plans to authenticated;
grant select, insert on public.attempt_events to authenticated;
grant select, insert on public.mastery_events to authenticated;
grant select on public.mastery_state to authenticated;
grant select, insert, update, delete on public.personal_words to authenticated;
grant select, insert, update, delete on public.user_settings to authenticated;
grant execute on function public.sync_server_time() to authenticated;
revoke update, delete on public.attempt_events from authenticated;
revoke update, delete on public.mastery_events from authenticated;
revoke insert, update, delete on public.mastery_state from authenticated;

-- Event tables intentionally have no UPDATE or DELETE grant/policy. Their
-- business payload is immutable; corrections are represented by new events.
