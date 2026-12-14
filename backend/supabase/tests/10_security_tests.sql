-- Security tests for RLS + lockout logic. Run after the stub + migrations.
-- Each block raises an exception (failing the run) if an expectation breaks.
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- ---------- fixtures (as superuser) ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'alice@example.com', '{"full_name":"Alice"}'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@example.com',   '{"name":"Bob"}'),
  ('00000000-0000-0000-0000-00000000000c', 'coach@example.com', '{}'),
  ('00000000-0000-0000-0000-00000000000d', 'admin@example.com', '{}');
update public.profiles set role = 'coach' where id = '00000000-0000-0000-0000-00000000000c';
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000d';

insert into public.programs (id, slug, title, requires_subscription, is_published) values
  ('10000000-0000-0000-0000-000000000001', 'strength-a', 'Strength A', true,  true),
  ('10000000-0000-0000-0000-000000000002', 'mobility',   'Mobility',   false, true),
  ('10000000-0000-0000-0000-000000000003', 'draft',      'Draft',      false, false);
insert into public.program_modules (id, program_id, position, title) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 0, 'Week 1'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 0, 'Day 1'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 0, 'Hidden');

-- Alice: prescribed Strength A (needs sub) + Mobility (no sub) + Draft (unpublished)
insert into public.prescriptions (user_id, program_id, prescribed_by) values
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c'),
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000c'),
  ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000c');
-- Bob: Strength A, expired prescription, but has a subscription
insert into public.prescriptions (user_id, program_id, starts_at, ends_at) values
  ('00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000001', now() - interval '60 days', now() - interval '1 day');
insert into public.subscriptions (user_id, plan, status, current_period_end) values
  ('00000000-0000-0000-0000-00000000000b', 'monthly', 'active', now() + interval '20 days');

insert into public.inquiries (user_id, name, email, subject, message) values
  ('00000000-0000-0000-0000-00000000000a', 'Alice', 'alice@example.com', 'Hi', 'Question'),
  (null, 'Anon', 'anon@example.com', 'Pricing', 'How much?');

-- helper to impersonate an API user
create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  if p is null then execute 'set role anon'; else execute 'set role authenticated'; end if;
end $$;

-- ---------- T1: profile auto-created from OAuth/password metadata ----------
do $$ begin
  assert (select full_name from public.profiles where id = '00000000-0000-0000-0000-00000000000a') = 'Alice', 'T1 full_name';
  assert (select full_name from public.profiles where id = '00000000-0000-0000-0000-00000000000b') = 'Bob', 'T1 name fallback';
end $$;

-- ---------- T2: anon sees nothing ----------
select pg_temp.as_user(null);
do $$ begin
  begin
    perform 1 from public.programs;
    raise exception 'T2 anon should not have table privilege';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- T3: Alice without subscription: only Mobility visible ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin
  assert (select array_agg(slug order by slug) from public.programs) = array['mobility'], 'T3 programs: ' || (select array_agg(slug)::text from public.programs);
  assert (select count(*) from public.program_modules) = 1, 'T3 modules';
  assert (select count(*) from public.profiles) = 1, 'T3 only own profile';
  assert (select count(*) from public.inquiries) = 1, 'T3 only own inquiry';
  assert (select count(*) from public.my_programs) = 1, 'T3 my_programs view';
end $$;
reset role;

-- ---------- T4: Alice gets a subscription -> Strength A unlocks ----------
insert into public.subscriptions (user_id, plan, status, current_period_end) values
  ('00000000-0000-0000-0000-00000000000a', 'monthly', 'trialing', now() + interval '7 days');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin
  assert (select array_agg(slug order by slug) from public.programs) = array['mobility','strength-a'], 'T4 programs';
  assert (select count(*) from public.subscriptions) = 1, 'T4 own subscription';
end $$;

-- ---------- T5: progress saving only on authorized modules ----------
insert into public.module_progress (module_id, data) values ('20000000-0000-0000-0000-000000000001', '{"reps":10}');
update public.module_progress set completed_at = now() where module_id = '20000000-0000-0000-0000-000000000001';
do $$ begin
  begin
    insert into public.module_progress (module_id) values ('20000000-0000-0000-0000-000000000003'); -- unpublished
    raise exception 'T5 should block unpublished module';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.module_progress (user_id, module_id) values ('00000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-000000000002');
    raise exception 'T5 should block writing for another user';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---------- T6: client cannot escalate or write privileged tables ----------
do $$ begin
  begin
    update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
    raise exception 'T6 role escalation allowed!';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.subscriptions (user_id, plan, status) values ('00000000-0000-0000-0000-00000000000a', 'x', 'active');
    raise exception 'T6 subscription insert allowed!';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.prescriptions (user_id, program_id) values ('00000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000003');
    raise exception 'T6 self-prescribe allowed!';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.auth_guard_check('alice@example.com', 'x');
    raise exception 'T6 guard callable by client!';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.custom_access_token_hook('{}'::jsonb);
    raise exception 'T6 hook callable by client!';
  exception when insufficient_privilege then null;
  end;
  update public.profiles set full_name = 'Alice B' where id = '00000000-0000-0000-0000-00000000000a';
  assert (select full_name from public.profiles where id = '00000000-0000-0000-0000-00000000000a') = 'Alice B', 'T6 own update';
  update public.profiles set full_name = 'hacked' where id = '00000000-0000-0000-0000-00000000000b';
end $$;
reset role;
do $$ begin
  assert (select full_name from public.profiles where id = '00000000-0000-0000-0000-00000000000b') = 'Bob', 'T6 cross-user update leaked';
end $$;

-- ---------- T7: Bob's prescription expired -> no access despite subscription ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  assert (select count(*) from public.programs) = 0, 'T7 expired prescription';
  assert (select count(*) from public.prescriptions) = 1, 'T7 still sees own prescription record';
end $$;
reset role;

-- ---------- T8: coach manages programs/prescriptions, sees inquiries; cannot change roles ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
do $$ begin
  assert (select count(*) from public.programs) = 3, 'T8 coach sees all programs';
  assert (select count(*) from public.inquiries) = 2, 'T8 coach sees inquiries';
  insert into public.prescriptions (user_id, program_id) values ('00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000002');
  update public.inquiries set status = 'open' where subject = 'Pricing';
  assert (select count(*) from public.subscriptions) = 0, 'T8 coach cannot read billing';
  begin
    update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000c';
    raise exception 'T8 coach self-promotion allowed!';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- T9: admin can suspend; suspended user loses access ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
update public.profiles set is_suspended = true where id = '00000000-0000-0000-0000-00000000000b';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  assert (select count(*) from public.programs) = 0, 'T9 suspended user still sees programs';
end $$;
reset role;

-- ---------- T10: hook adds role claim, rejects suspended ----------
do $$
declare r jsonb;
begin
  r := public.custom_access_token_hook(jsonb_build_object(
    'user_id', '00000000-0000-0000-0000-00000000000c', 'authentication_method', 'oauth',
    'claims', jsonb_build_object('email', 'coach@example.com')));
  assert r -> 'claims' ->> 'user_role' = 'coach', 'T10 role claim: ' || r::text;
  r := public.custom_access_token_hook(jsonb_build_object(
    'user_id', '00000000-0000-0000-0000-00000000000b', 'authentication_method', 'token_refresh',
    'claims', jsonb_build_object('email', 'bob@example.com')));
  assert (r -> 'error' ->> 'http_code')::int = 403, 'T10 suspended not blocked';
end $$;

-- ---------- T11: lockout after 5 failures; hook blocks password login only ----------
do $$
declare r jsonb; i int;
begin
  for i in 1..4 loop
    r := public.auth_guard_record('Alice@Example.com ', 'iphash1', false);
    assert (r ->> 'allowed')::boolean, 'T11 locked too early at ' || i;
  end loop;
  r := public.auth_guard_record('alice@example.com', 'iphash1', false);
  assert not (r ->> 'allowed')::boolean and r ->> 'reason' = 'account_locked', 'T11 not locked: ' || r::text;
  assert (r ->> 'retry_after_seconds')::int between 890 and 900, 'T11 duration ' || r::text;
  assert not (public.auth_guard_check('ALICE@example.com', 'other-ip') ->> 'allowed')::boolean, 'T11 lock is per-account';
  assert (public.auth_guard_check('carol@example.com', 'iphash1') ->> 'allowed')::boolean, 'T11 other account fine';

  r := public.custom_access_token_hook(jsonb_build_object(
    'user_id', '00000000-0000-0000-0000-00000000000a', 'authentication_method', 'password',
    'claims', jsonb_build_object('email', 'alice@example.com')));
  assert (r -> 'error' ->> 'http_code')::int = 429, 'T11 hook should block password login';
  r := public.custom_access_token_hook(jsonb_build_object(
    'user_id', '00000000-0000-0000-0000-00000000000a', 'authentication_method', 'oauth',
    'claims', jsonb_build_object('email', 'alice@example.com')));
  assert r ? 'claims', 'T11 OAuth login should still work during password lockout';
end $$;

-- ---------- T12: escalation doubles the next lockout ----------
-- simulate the first lockout expiring
update private.account_lockouts set locked_until = now() - interval '1 second', updated_at = now() - interval '16 minutes';
update private.login_attempts set created_at = now() - interval '16 minutes';
do $$
declare r jsonb; i int;
begin
  assert (public.auth_guard_check('alice@example.com', 'iphash1') ->> 'allowed')::boolean, 'T12 should be unlocked';
  for i in 1..5 loop r := public.auth_guard_record('alice@example.com', 'iphash2', false); end loop;
  assert (r ->> 'retry_after_seconds')::int between 1790 and 1800, 'T12 expected 30m: ' || r::text;
end $$;

-- ---------- T13: IP block after 30 failures across many accounts ----------
do $$
declare r jsonb; i int;
begin
  for i in 1..30 loop r := public.auth_guard_record('victim' || i || '@example.com', 'spray-ip', false); end loop;
  assert r ->> 'reason' = 'ip_blocked', 'T13 ip not blocked: ' || r::text;
  assert (public.auth_guard_check('new@example.com', 'spray-ip') ->> 'reason') = 'ip_blocked', 'T13 check';
end $$;

-- ---------- T14: success clears lock; stored data is hashed ----------
do $$ begin
  perform public.auth_guard_record('alice@example.com', 'iphash9', true);
  assert (public.auth_guard_check('alice@example.com', 'iphash9') ->> 'allowed')::boolean, 'T14 success should unlock';
  assert not exists (select 1 from private.login_attempts where email_hash like '%@%'), 'T14 plaintext email stored';
end $$;

\echo 'ALL SECURITY TESTS PASSED'
