-- =============================================================================
-- Exercise library + Stripe billing.
--
-- Exercise library
--   exercises         : the master list of movements (name, category, muscles,
--                       equipment, coaching cues, demo video). Any signed-in
--                       user can read PUBLISHED exercises; staff manage them.
--   module_exercises  : the exercises inside a program module, with the dose
--                       (sets, reps, load, rest, tempo). Readable only by
--                       clients who can already read that module.
--
-- Billing (Stripe)
--   billing_plans     : what can be bought. Public (shown on the pricing page).
--                       The Worker only ever creates checkouts for a price ID
--                       listed here as active, so a browser can't pick its own.
--   billing_customers : user <-> Stripe customer link. Server-only writes.
--   stripe_events     : webhook event IDs already processed (replay guard).
--                       Server-only; nobody else can read or write it.
--   Card data never touches this database: Stripe Checkout collects it.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.exercise_category as enum
  ('strength', 'power', 'speed', 'agility', 'conditioning', 'mobility', 'core', 'recovery', 'skill');
create type public.exercise_level as enum ('beginner', 'intermediate', 'advanced');
create type public.billing_mode as enum ('subscription', 'payment');

-- ---------------------------------------------------------------------------
-- Exercises
-- ---------------------------------------------------------------------------
create table public.exercises (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  name           text not null check (char_length(name) between 1 and 120),
  category       public.exercise_category not null,
  level          public.exercise_level not null default 'beginner',
  primary_muscles text[] not null default '{}' check (cardinality(primary_muscles) <= 12),
  equipment      text[] not null default '{}' check (cardinality(equipment) <= 12),
  instructions   text check (char_length(instructions) <= 4000),
  coaching_cues  text[] not null default '{}' check (cardinality(coaching_cues) <= 12),
  video_url      text check (video_url is null or (video_url ~ '^https://' and char_length(video_url) <= 2048)),
  thumbnail_url  text check (thumbnail_url is null or (thumbnail_url ~ '^https://' and char_length(thumbnail_url) <= 2048)),
  is_published   boolean not null default false,
  created_by     uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index exercises_category_idx on public.exercises (category) where is_published;

create trigger exercises_touch before update on public.exercises
  for each row execute function private.touch_updated_at();

create table public.module_exercises (
  id            uuid primary key default gen_random_uuid(),
  module_id     uuid not null references public.program_modules (id) on delete cascade,
  exercise_id   uuid not null references public.exercises (id) on delete restrict,
  position      integer not null check (position >= 0),
  sets          smallint check (sets between 1 and 20),
  reps          text check (char_length(reps) <= 40),          -- "8", "6-8", "30s", "AMRAP"
  load          text check (char_length(load) <= 80),          -- "70% 1RM", "RPE 7", "bodyweight"
  rest_seconds  smallint check (rest_seconds between 0 and 900),
  tempo         text check (char_length(tempo) <= 20),         -- "3-1-1-0"
  notes         text check (char_length(notes) <= 1000),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (module_id, position)
);
create index module_exercises_exercise_idx on public.module_exercises (exercise_id);

create trigger module_exercises_touch before update on public.module_exercises
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Billing
-- ---------------------------------------------------------------------------
create table public.billing_plans (
  code             text primary key check (code ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(code) <= 40),
  name             text not null check (char_length(name) between 1 and 120),
  description      text check (char_length(description) <= 1000),
  stripe_price_id  text not null unique check (stripe_price_id ~ '^price_[A-Za-z0-9]+$'),
  mode             public.billing_mode not null default 'subscription',
  -- For one-time ("payment") plans: how many days of access a purchase grants.
  access_days      integer check (access_days between 1 and 3650),
  amount_cents     integer not null check (amount_cents >= 0),   -- display only; Stripe is the source of truth
  currency         text not null default 'usd' check (currency ~ '^[a-z]{3}$'),
  interval_label   text check (char_length(interval_label) <= 20), -- "month", "year", "one-time"
  is_active        boolean not null default true,
  sort_order       integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (mode = 'subscription' or access_days is not null)
);

create trigger billing_plans_touch before update on public.billing_plans
  for each row execute function private.touch_updated_at();

create table public.billing_customers (
  user_id             uuid primary key references public.profiles (id) on delete cascade,
  stripe_customer_id  text not null unique check (stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  created_at          timestamptz not null default now()
);

create table public.stripe_events (
  id           text primary key check (id ~ '^evt_[A-Za-z0-9]+$'),
  type         text not null check (char_length(type) <= 100),
  received_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Privileges. Supabase's default privileges give anon/authenticated ALL on new
-- tables, so start from nothing and grant back only what's needed.
-- ---------------------------------------------------------------------------
revoke all on public.exercises, public.module_exercises, public.billing_plans,
              public.billing_customers, public.stripe_events
  from anon, authenticated;

grant select, insert, update, delete on public.exercises, public.module_exercises to authenticated;
grant select on public.billing_plans to anon, authenticated;
grant insert, update, delete on public.billing_plans to authenticated;  -- RLS: admins only
grant select on public.billing_customers to authenticated;              -- RLS: own row only
-- stripe_events: no grants at all. Only the Worker's secret key (service_role).

alter table public.exercises         enable row level security;
alter table public.module_exercises  enable row level security;
alter table public.billing_plans     enable row level security;
alter table public.billing_customers enable row level security;
alter table public.stripe_events     enable row level security;

-- exercises
create policy "exercises: read published or staff" on public.exercises
  for select to authenticated
  using (is_published or (select private.is_staff()));
create policy "exercises: staff insert" on public.exercises
  for insert to authenticated with check ((select private.is_staff()));
create policy "exercises: staff update" on public.exercises
  for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy "exercises: staff delete" on public.exercises
  for delete to authenticated using ((select private.is_staff()));

-- module_exercises: same gate as the module they belong to
create policy "module_exercises: read when module authorized" on public.module_exercises
  for select to authenticated
  using ((select private.can_access_module(module_id)));
create policy "module_exercises: staff insert" on public.module_exercises
  for insert to authenticated with check ((select private.is_staff()));
create policy "module_exercises: staff update" on public.module_exercises
  for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy "module_exercises: staff delete" on public.module_exercises
  for delete to authenticated using ((select private.is_staff()));

-- billing_plans: everyone sees active plans; admins manage
create policy "billing_plans: anon read active" on public.billing_plans
  for select to anon
  using (is_active);
create policy "billing_plans: read active or admin" on public.billing_plans
  for select to authenticated
  using (is_active or (select private.is_admin()));
create policy "billing_plans: admin insert" on public.billing_plans
  for insert to authenticated with check ((select private.is_admin()));
create policy "billing_plans: admin update" on public.billing_plans
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "billing_plans: admin delete" on public.billing_plans
  for delete to authenticated using ((select private.is_admin()));

-- billing_customers: read own (staff can read all for support)
create policy "billing_customers: read own or staff" on public.billing_customers
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_staff()));

-- ---------------------------------------------------------------------------
-- Convenience view: a program module's workout, in order, with exercise detail.
-- security_invoker so the caller's RLS applies to both tables.
-- ---------------------------------------------------------------------------
create view public.module_workouts
with (security_invoker = true) as
  select me.module_id, me.position, me.sets, me.reps, me.load, me.rest_seconds, me.tempo, me.notes,
         e.id as exercise_id, e.slug, e.name, e.category, e.level, e.primary_muscles, e.equipment,
         e.instructions, e.coaching_cues, e.video_url, e.thumbnail_url
  from public.module_exercises me
  join public.exercises e on e.id = me.exercise_id;

revoke all on public.module_workouts from anon, authenticated;
grant select on public.module_workouts to authenticated;
