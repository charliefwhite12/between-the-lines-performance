-- Tests for the exercise library and billing tables. Run after 10_security_tests.sql
-- (reuses its fixtures: Alice = client with Strength A + Mobility, Bob = expired
-- prescription, coach, admin).
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  if p is null then execute 'set role anon'; else execute 'set role authenticated'; end if;
end $$;

-- ---------- fixtures ----------
insert into public.exercises (id, slug, name, category, is_published) values
  ('30000000-0000-0000-0000-000000000001', 'back-squat', 'Back Squat', 'strength', true),
  ('30000000-0000-0000-0000-000000000002', 'secret-drill', 'Secret Drill', 'skill', false);
insert into public.module_exercises (module_id, exercise_id, position, sets, reps) values
  ('20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 0, 4, '6'),   -- Strength A
  ('20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001', 0, 3, '5');   -- Draft (unpublished)
insert into public.billing_plans (code, name, stripe_price_id, amount_cents, interval_label) values
  ('monthly', 'Monthly', 'price_monthly123', 2900, 'month');
insert into public.billing_plans (code, name, stripe_price_id, amount_cents, is_active) values
  ('legacy', 'Old plan', 'price_old123', 1900, false);
insert into public.billing_customers (user_id, stripe_customer_id) values
  ('00000000-0000-0000-0000-00000000000a', 'cus_alice'),
  ('00000000-0000-0000-0000-00000000000b', 'cus_bob');
insert into public.stripe_events (id, type) values ('evt_1', 'checkout.session.completed');

-- ---------- E1: anon sees active plans only, nothing else ----------
select pg_temp.as_user(null);
do $$ begin
  assert (select array_agg(code) from public.billing_plans) = array['monthly'], 'E1 anon plans';
  begin
    perform 1 from public.exercises;
    raise exception 'E1 anon read exercises';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.billing_customers;
    raise exception 'E1 anon read billing_customers';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- E2: client reads published exercises + only authorized workouts ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin
  assert (select array_agg(slug) from public.exercises) = array['back-squat'], 'E2 published only';
  assert (select count(*) from public.module_exercises) = 1, 'E2 module_exercises gated by module';
  assert (select count(*) from public.module_workouts) = 1, 'E2 module_workouts view';
  assert (select stripe_customer_id from public.billing_customers) = 'cus_alice', 'E2 own customer only';
  assert (select count(*) from public.billing_customers) = 1, 'E2 one customer row';
end $$;

-- ---------- E3: client cannot write library, plans, customers or events ----------
do $$ begin
  begin
    insert into public.exercises (slug, name, category) values ('x', 'X', 'core');
    raise exception 'E3 client created exercise';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.billing_plans set amount_cents = 0 where code = 'monthly';
    -- RLS hides the row from the update: verify nothing changed
    if (select amount_cents from public.billing_plans where code = 'monthly') = 0 then
      raise exception 'E3 client changed price';
    end if;
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.billing_customers (user_id, stripe_customer_id) values ('00000000-0000-0000-0000-00000000000a', 'cus_evil');
    raise exception 'E3 client linked customer';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.stripe_events;
    raise exception 'E3 client read stripe_events';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- E4: Bob (expired prescription) sees library, not workouts ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  assert (select count(*) from public.exercises) = 1, 'E4 library visible';
  assert (select count(*) from public.module_exercises) = 0, 'E4 workouts hidden';
end $$;
reset role;

-- ---------- E5: coach manages library and sees drafts; cannot edit plans ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
do $$ begin
  assert (select count(*) from public.exercises) = 2, 'E5 coach sees drafts';
  insert into public.exercises (slug, name, category, is_published) values ('box-jump', 'Box Jump', 'power', true);
  update public.exercises set level = 'intermediate' where slug = 'box-jump';
  assert (select count(*) from public.module_exercises) = 2, 'E5 coach sees all workouts';
  update public.billing_plans set amount_cents = 1 where code = 'monthly';
end $$;
reset role;
do $$ begin
  assert (select amount_cents from public.billing_plans where code = 'monthly') = 2900, 'E5 coach changed plan';
end $$;

-- ---------- E6: admin manages plans ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
do $$ begin
  update public.billing_plans set amount_cents = 3900 where code = 'monthly';
  assert (select count(*) from public.billing_plans) = 2, 'E6 admin sees inactive plans';
end $$;
reset role;
do $$ begin
  assert (select amount_cents from public.billing_plans where code = 'monthly') = 3900, 'E6 admin update';
end $$;

-- ---------- E7: data checks ----------
do $$ begin
  begin
    insert into public.billing_plans (code, name, stripe_price_id, amount_cents, mode) values ('pack', 'Pack', 'price_pack1', 9900, 'payment');
    raise exception 'E7 one-time plan without access_days';
  exception when check_violation then null;
  end;
  begin
    insert into public.exercises (slug, name, category, video_url) values ('bad', 'Bad', 'core', 'javascript:alert(1)');
    raise exception 'E7 non-https video url';
  exception when check_violation then null;
  end;
  begin
    delete from public.exercises where slug = 'back-squat';
    raise exception 'E7 deleted exercise still used in a workout';
  exception when foreign_key_violation then null;
  end;
end $$;

\echo 'ALL EXERCISE + BILLING TESTS PASSED'
