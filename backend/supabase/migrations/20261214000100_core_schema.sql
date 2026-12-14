-- =============================================================================
-- Core schema: accounts, prescribed programs, subscriptions, saved progress,
-- customer inquiries. Every table is protected by Row Level Security (RLS).
--
-- Access model
--   client : sees/edits only their own profile, progress, inquiries; can read a
--            program only while it is prescribed to them (and, if the program
--            requires it, while they hold an active subscription).
--   coach  : staff. Can manage programs and prescriptions, read client data and
--            work the inquiry queue.
--   admin  : coach + can change roles / suspend accounts.
--   service_role (Cloudflare Worker / payment webhooks only): bypasses RLS.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- Helpers live in a schema that is NOT exposed through the Data API.
create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_role            as enum ('client', 'coach', 'admin');
create type public.prescription_status as enum ('active', 'paused', 'completed', 'revoked');
create type public.subscription_status as enum ('trialing', 'active', 'past_due', 'canceled', 'incomplete', 'expired');
create type public.inquiry_status      as enum ('new', 'open', 'resolved', 'spam');
create type public.inquiry_category    as enum ('general', 'billing', 'subscription', 'program', 'technical', 'other');

-- ---------------------------------------------------------------------------
-- Shared trigger: keep updated_at current
-- ---------------------------------------------------------------------------
create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profiles (one row per auth user = "account saving")
-- ---------------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  email         text,
  full_name     text check (char_length(full_name) <= 120),
  phone         text check (char_length(phone) <= 32),
  avatar_url    text check (char_length(avatar_url) <= 2048),
  preferences   jsonb not null default '{}'::jsonb
                check (jsonb_typeof(preferences) = 'object' and pg_column_size(preferences) <= 16384),
  role          public.app_role not null default 'client',
  is_suspended  boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

-- Create a profile automatically for every new user (password or OAuth).
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), 120),
    left(new.raw_user_meta_data ->> 'avatar_url', 2048)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Keep profiles.email in sync if the user changes their email.
create or replace function private.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.handle_user_email_change();

-- ---------------------------------------------------------------------------
-- Role helpers (SECURITY DEFINER so they can read profiles without RLS
-- recursion). They only ever answer about the *calling* user.
-- ---------------------------------------------------------------------------
create or replace function private.current_role_of_user()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
  from public.profiles p
  where p.id = (select auth.uid()) and not p.is_suspended
$$;

create or replace function private.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_role_of_user() in ('coach', 'admin'), false)
$$;

create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_role_of_user() = 'admin', false)
$$;

-- Only admins (or trusted server roles) may change role / suspension / email.
-- SECURITY INVOKER on purpose: current_user must be the real caller's role.
create or replace function private.guard_profile_privileged_columns()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (new.role is distinct from old.role
      or new.is_suspended is distinct from old.is_suspended
      or new.email is distinct from old.email
      or new.id <> old.id)
     and current_user not in ('postgres', 'service_role', 'supabase_admin')
     and not private.is_admin()
  then
    raise exception 'not allowed to change role, suspension, email or id'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger profiles_guard before update on public.profiles
  for each row execute function private.guard_profile_privileged_columns();

-- ---------------------------------------------------------------------------
-- Programs & their content
-- ---------------------------------------------------------------------------
create table public.programs (
  id                     uuid primary key default gen_random_uuid(),
  slug                   text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  title                  text not null check (char_length(title) between 1 and 160),
  summary                text check (char_length(summary) <= 2000),
  requires_subscription  boolean not null default true,
  is_published           boolean not null default false,
  created_by             uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create trigger programs_touch before update on public.programs
  for each row execute function private.touch_updated_at();

create table public.program_modules (
  id          uuid primary key default gen_random_uuid(),
  program_id  uuid not null references public.programs (id) on delete cascade,
  position    integer not null check (position >= 0),
  title       text not null check (char_length(title) between 1 and 160),
  content     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (program_id, position)
);
create index program_modules_program_idx on public.program_modules (program_id);

create trigger program_modules_touch before update on public.program_modules
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Prescriptions: which client is authorized for which program, and when.
-- ---------------------------------------------------------------------------
create table public.prescriptions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  program_id     uuid not null references public.programs (id) on delete cascade,
  prescribed_by  uuid references public.profiles (id) on delete set null default auth.uid(),
  status         public.prescription_status not null default 'active',
  starts_at      timestamptz not null default now(),
  ends_at        timestamptz,
  notes          text check (char_length(notes) <= 4000),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index prescriptions_user_idx on public.prescriptions (user_id, program_id);
create index prescriptions_program_idx on public.prescriptions (program_id);

create trigger prescriptions_touch before update on public.prescriptions
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Subscriptions (written ONLY by trusted server code, e.g. a payment webhook
-- running with the secret key). Clients can read their own.
-- ---------------------------------------------------------------------------
create table public.subscriptions (
  id                        uuid primary key default gen_random_uuid(),
  user_id                   uuid not null references public.profiles (id) on delete cascade,
  plan                      text not null check (char_length(plan) <= 80),
  status                    public.subscription_status not null,
  provider                  text check (char_length(provider) <= 40),
  provider_customer_id      text check (char_length(provider_customer_id) <= 255),
  provider_subscription_id  text unique check (char_length(provider_subscription_id) <= 255),
  current_period_end        timestamptz,
  cancel_at_period_end      boolean not null default false,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create index subscriptions_user_idx on public.subscriptions (user_id);

create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Saved progress per module ("account saving" of program work)
-- ---------------------------------------------------------------------------
create table public.module_progress (
  user_id       uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  module_id     uuid not null references public.program_modules (id) on delete cascade,
  completed_at  timestamptz,
  data          jsonb not null default '{}'::jsonb
                check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 32768),
  updated_at    timestamptz not null default now(),
  primary key (user_id, module_id)
);
create index module_progress_module_idx on public.module_progress (module_id);

create trigger module_progress_touch before update on public.module_progress
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Customer inquiries. Inserted only by the Cloudflare Worker (after Turnstile
-- + rate limiting), never directly from browsers.
-- ---------------------------------------------------------------------------
create table public.inquiries (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid references public.profiles (id) on delete set null,
  name            text not null check (char_length(name) between 1 and 120),
  email           text not null check (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  category        public.inquiry_category not null default 'general',
  subject         text not null check (char_length(subject) between 1 and 200),
  message         text not null check (char_length(message) between 1 and 5000),
  status          public.inquiry_status not null default 'new',
  source_ip_hash  text check (char_length(source_ip_hash) <= 128),
  user_agent      text check (char_length(user_agent) <= 512),
  handled_by      uuid references public.profiles (id) on delete set null,
  internal_notes  text check (char_length(internal_notes) <= 8000),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index inquiries_user_idx on public.inquiries (user_id);
create index inquiries_status_idx on public.inquiries (status, created_at desc);

create trigger inquiries_touch before update on public.inquiries
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Access decision helpers
-- ---------------------------------------------------------------------------
create or replace function private.has_active_subscription(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.subscriptions s
    where s.user_id = p_user
      and s.status in ('active', 'trialing')
      and (s.current_period_end is null or s.current_period_end > now())
  )
$$;

-- True when the CALLING user may read the given program and its modules.
create or replace function private.can_access_program(p_program uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.is_staff()
    or exists (
      select 1
      from public.prescriptions rx
      join public.programs pg  on pg.id = rx.program_id
      join public.profiles pr  on pr.id = rx.user_id
      where rx.program_id = p_program
        and rx.user_id    = (select auth.uid())
        and rx.status     = 'active'
        and rx.starts_at <= now()
        and (rx.ends_at is null or rx.ends_at > now())
        and pg.is_published
        and not pr.is_suspended
        and (not pg.requires_subscription or private.has_active_subscription(rx.user_id))
    )
$$;

create or replace function private.can_access_module(p_module uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.program_modules m
    where m.id = p_module and private.can_access_program(m.program_id)
  )
$$;

-- Functions are executable by PUBLIC by default; lock them all down, then
-- grant only what RLS policies need.
revoke execute on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function
  private.is_staff(),
  private.is_admin(),
  private.can_access_program(uuid),
  private.can_access_module(uuid)
to authenticated;

-- ---------------------------------------------------------------------------
-- Privileges: nothing for anon; column-scoped updates for authenticated.
-- ---------------------------------------------------------------------------
revoke all on public.profiles, public.programs, public.program_modules,
              public.prescriptions, public.subscriptions,
              public.module_progress, public.inquiries
  from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (full_name, phone, avatar_url, preferences, role, is_suspended) on public.profiles to authenticated;

grant select, insert, update, delete on public.programs, public.program_modules, public.prescriptions to authenticated;
grant select on public.subscriptions to authenticated;
grant select, insert, update, delete on public.module_progress to authenticated;
grant select on public.inquiries to authenticated;
grant update (status, handled_by, internal_notes) on public.inquiries to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles        enable row level security;
alter table public.programs        enable row level security;
alter table public.program_modules enable row level security;
alter table public.prescriptions   enable row level security;
alter table public.subscriptions   enable row level security;
alter table public.module_progress enable row level security;
alter table public.inquiries       enable row level security;

-- profiles
create policy "profiles: read own or staff" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select private.is_staff()));
create policy "profiles: update own or admin" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()))
  with check (id = (select auth.uid()) or (select private.is_admin()));

-- programs
create policy "programs: read when authorized" on public.programs
  for select to authenticated
  using ((select private.can_access_program(id)));
create policy "programs: staff insert" on public.programs
  for insert to authenticated with check ((select private.is_staff()));
create policy "programs: staff update" on public.programs
  for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy "programs: staff delete" on public.programs
  for delete to authenticated using ((select private.is_staff()));

-- program_modules
create policy "modules: read when authorized" on public.program_modules
  for select to authenticated
  using ((select private.can_access_program(program_id)));
create policy "modules: staff insert" on public.program_modules
  for insert to authenticated with check ((select private.is_staff()));
create policy "modules: staff update" on public.program_modules
  for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy "modules: staff delete" on public.program_modules
  for delete to authenticated using ((select private.is_staff()));

-- prescriptions
create policy "prescriptions: read own or staff" on public.prescriptions
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_staff()));
create policy "prescriptions: staff insert" on public.prescriptions
  for insert to authenticated with check ((select private.is_staff()));
create policy "prescriptions: staff update" on public.prescriptions
  for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy "prescriptions: staff delete" on public.prescriptions
  for delete to authenticated using ((select private.is_staff()));

-- subscriptions (read-only for users; writes via service_role only)
create policy "subscriptions: read own or admin" on public.subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

-- module_progress
create policy "progress: read own or staff" on public.module_progress
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_staff()));
create policy "progress: insert own for authorized module" on public.module_progress
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_access_module(module_id));
create policy "progress: update own for authorized module" on public.module_progress
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and private.can_access_module(module_id));
create policy "progress: delete own" on public.module_progress
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- inquiries (no insert policy: only the Worker, via service_role, inserts)
create policy "inquiries: read own or staff" on public.inquiries
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_staff()));
create policy "inquiries: staff update" on public.inquiries
  for update to authenticated
  using ((select private.is_staff())) with check ((select private.is_staff()));

-- ---------------------------------------------------------------------------
-- Convenience view for the client app: "my programs"
-- (security_invoker so RLS of the caller applies)
-- ---------------------------------------------------------------------------
create view public.my_programs with (security_invoker = true) as
  select pg.id, pg.slug, pg.title, pg.summary,
         rx.status as prescription_status, rx.starts_at, rx.ends_at
  from public.prescriptions rx
  join public.programs pg on pg.id = rx.program_id
  where rx.user_id = (select auth.uid());

revoke all on public.my_programs from anon;
grant select on public.my_programs to authenticated;
