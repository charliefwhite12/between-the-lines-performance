-- =============================================================================
-- Brute-force protection & login limiting (Supabase FREE tier compatible)
--
-- The Supabase "Password Verification Attempt" hook is Team/Enterprise only, so
-- we use a two-layer design that works on the Free plan:
--
--  1. The Cloudflare Worker (the only place the app sends password logins)
--     calls auth_guard_check() BEFORE forwarding a login to Supabase Auth and
--     auth_guard_record() AFTER, which counts failures per account and per IP
--     and applies escalating lockouts.
--
--  2. The free "Custom Access Token" hook refuses to mint a token for a
--     password login while the account is locked, or for a suspended account,
--     even if the attacker bypasses the Worker and calls Supabase directly.
--     (Direct calls are also forced through Turnstile by enabling CAPTCHA in
--     Supabase Auth settings.)
--
-- Emails and IPs are stored only as SHA-256 hashes.
-- =============================================================================

-- Tunables (edit here; the functions read them)
create table private.auth_guard_settings (
  id                         boolean primary key default true check (id),
  max_failures_per_account   integer  not null default 5,     -- failures in window -> lockout
  account_window             interval not null default '15 minutes',
  base_lockout               interval not null default '15 minutes', -- doubles each repeat lockout
  max_lockout                interval not null default '24 hours',
  max_failures_per_ip        integer  not null default 30,
  ip_window                  interval not null default '15 minutes',
  ip_block                   interval not null default '1 hour'
);
insert into private.auth_guard_settings default values;

create table private.login_attempts (
  id          bigint generated always as identity primary key,
  email_hash  text not null,
  ip_hash     text,
  succeeded   boolean not null,
  created_at  timestamptz not null default now()
);
create index login_attempts_email_idx on private.login_attempts (email_hash, created_at desc);
create index login_attempts_ip_idx    on private.login_attempts (ip_hash, created_at desc);

create table private.account_lockouts (
  email_hash     text primary key,
  locked_until   timestamptz,
  lockout_count  integer not null default 0,
  updated_at     timestamptz not null default now()
);

create table private.ip_blocks (
  ip_hash        text primary key,
  blocked_until  timestamptz not null
);

create or replace function private.email_hash(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(lower(btrim(coalesce(p_email, ''))), 'sha256'), 'hex')
$$;

-- ---------------------------------------------------------------------------
-- Check before attempting a password login.
-- Returns {"allowed": bool, "retry_after_seconds": int, "reason": text|null}
-- ---------------------------------------------------------------------------
create or replace function public.auth_guard_check(p_email text, p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email_hash text := private.email_hash(p_email);
  v_until      timestamptz;
begin
  select blocked_until into v_until
  from private.ip_blocks
  where ip_hash = p_ip_hash and blocked_until > now();
  if found then
    return jsonb_build_object('allowed', false, 'reason', 'ip_blocked',
      'retry_after_seconds', ceil(extract(epoch from v_until - now()))::int);
  end if;

  select locked_until into v_until
  from private.account_lockouts
  where email_hash = v_email_hash and locked_until > now();
  if found then
    return jsonb_build_object('allowed', false, 'reason', 'account_locked',
      'retry_after_seconds', ceil(extract(epoch from v_until - now()))::int);
  end if;

  return jsonb_build_object('allowed', true, 'reason', null, 'retry_after_seconds', 0);
end;
$$;

-- ---------------------------------------------------------------------------
-- Record the outcome of a password login and apply lockouts.
-- Returns the same shape as auth_guard_check (state AFTER recording).
-- ---------------------------------------------------------------------------
create or replace function public.auth_guard_record(p_email text, p_ip_hash text, p_success boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s             private.auth_guard_settings%rowtype;
  v_email_hash  text := private.email_hash(p_email);
  v_since       timestamptz;
  v_failures    integer;
  v_ip_failures integer;
  v_count       integer;
  v_duration    interval;
begin
  select * into s from private.auth_guard_settings where id;

  insert into private.login_attempts (email_hash, ip_hash, succeeded)
  values (v_email_hash, p_ip_hash, p_success);

  if p_success then
    -- Successful login clears the active lock but keeps the escalation counter
    -- (it decays below) so an attacker can't reset escalation cheaply.
    update private.account_lockouts
       set locked_until = null, updated_at = now()
     where email_hash = v_email_hash;
    return public.auth_guard_check(p_email, p_ip_hash);
  end if;

  -- Count failures since the later of (window start, last successful login,
  -- last lockout change) so a fresh lockout requires fresh failures.
  select greatest(
           now() - s.account_window,
           coalesce((select max(created_at) from private.login_attempts
                      where email_hash = v_email_hash and succeeded), '-infinity'),
           coalesce((select updated_at from private.account_lockouts
                      where email_hash = v_email_hash and locked_until is not null), '-infinity'))
    into v_since;

  select count(*) into v_failures
  from private.login_attempts
  where email_hash = v_email_hash and not succeeded and created_at >= v_since;

  if v_failures >= s.max_failures_per_account then
    -- Escalation counter decays after a quiet day.
    select case when updated_at < now() - interval '24 hours' then 0 else lockout_count end
      into v_count
    from private.account_lockouts where email_hash = v_email_hash;
    v_count := coalesce(v_count, 0);

    v_duration := least(s.base_lockout * power(2, least(v_count, 10)), s.max_lockout);

    insert into private.account_lockouts (email_hash, locked_until, lockout_count, updated_at)
    values (v_email_hash, now() + v_duration, v_count + 1, now())
    on conflict (email_hash) do update
      set locked_until  = excluded.locked_until,
          lockout_count = excluded.lockout_count,
          updated_at    = now();
  end if;

  if p_ip_hash is not null then
    select count(*) into v_ip_failures
    from private.login_attempts
    where ip_hash = p_ip_hash and not succeeded and created_at >= now() - s.ip_window;

    if v_ip_failures >= s.max_failures_per_ip then
      insert into private.ip_blocks (ip_hash, blocked_until)
      values (p_ip_hash, now() + s.ip_block)
      on conflict (ip_hash) do update set blocked_until = excluded.blocked_until;
    end if;
  end if;

  return public.auth_guard_check(p_email, p_ip_hash);
end;
$$;

-- Admin helper: unlock an account manually (e.g. after support verifies identity).
create or replace function public.admin_unlock_account(p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (current_user in ('postgres', 'service_role') or private.is_admin()) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  delete from private.account_lockouts where email_hash = private.email_hash(p_email);
end;
$$;

-- Housekeeping: call daily (pg_cron is available on the free plan).
create or replace function private.purge_auth_guard_data()
returns void
language sql
set search_path = ''
as $$
  delete from private.login_attempts   where created_at   < now() - interval '30 days';
  delete from private.ip_blocks        where blocked_until < now();
  delete from private.account_lockouts where (locked_until is null or locked_until < now())
                                         and updated_at < now() - interval '30 days';
$$;

revoke execute on function public.auth_guard_check(text, text)           from public, anon, authenticated;
revoke execute on function public.auth_guard_record(text, text, boolean) from public, anon, authenticated;
revoke execute on function public.admin_unlock_account(text)             from public, anon;
revoke execute on function private.email_hash(text), private.purge_auth_guard_data() from public, anon, authenticated;
grant  execute on function public.auth_guard_check(text, text)           to service_role;
grant  execute on function public.auth_guard_record(text, text, boolean) to service_role;
revoke execute on function public.admin_unlock_account(text)             from authenticated;
grant  execute on function public.admin_unlock_account(text)             to service_role;  -- admins run it from the SQL Editor

-- =============================================================================
-- Custom Access Token hook (FREE plan)
-- Enable in Dashboard -> Authentication -> Hooks -> Custom Access Token ->
-- Postgres function public.custom_access_token_hook
-- =============================================================================
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id   uuid  := (event ->> 'user_id')::uuid;
  v_method    text  := event ->> 'authentication_method';
  v_claims    jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  v_role      public.app_role;
  v_suspended boolean;
begin
  select role, is_suspended into v_role, v_suspended
  from public.profiles where id = v_user_id;

  -- Suspended accounts can't sign in or refresh (kicked out at next refresh).
  if coalesce(v_suspended, false) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403, 'message', 'This account is suspended. Please contact support.'));
  end if;

  -- Locked accounts can't complete a password login, even via direct API calls.
  if v_method = 'password' and exists (
       select 1 from private.account_lockouts
       where email_hash = private.email_hash(v_claims ->> 'email')
         and locked_until > now())
  then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 429, 'message', 'Too many sign-in attempts. Please try again later.'));
  end if;

  -- Expose the app role to the client (UI only; RLS never trusts this claim).
  v_claims := jsonb_set(v_claims, '{user_role}', to_jsonb(coalesce(v_role, 'client')::text));
  return jsonb_set(event, '{claims}', v_claims);
end;
$$;

revoke execute on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;
grant  execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
grant  usage on schema public to supabase_auth_admin;
