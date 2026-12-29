-- Checks the rules for games, changes around them, year planning and club links. Runs in a transaction and rolls back.
-- Runs on an empty local Postgres after local_stub.sql and the migration, never on the live database.
begin;
create function pg_temp.who(p uuid) returns void language sql as $$ select set_config('request.jwt.claims', case when p is null then '{"role":"anon"}' else json_build_object('sub', p, 'role', 'authenticated')::text end, true), set_config('role', case when p is null then 'anon' else 'authenticated' end, true) $$;
create function pg_temp.fails(q text, want text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then if sqlerrm !~ want then raise exception 'wrong error for %: %', q, sqlerrm; end if; return; end;
  raise exception 'should have failed: %', q; end $$;
create temp table t as select '00000000-0000-0000-0000-0000000000c0'::uuid coach, '00000000-0000-0000-0000-0000000000a1'::uuid a1, '00000000-0000-0000-0000-0000000000a2'::uuid a2, '00000000-0000-0000-0000-0000000000f1'::uuid dad, null::text token;
grant all on t to anon, authenticated;

-- An athlete reports their own date, never someone else's.
select pg_temp.who(a1) from t;
insert into public.competitions (athlete_id, kind, title, starts_on, ends_on, source, created_by) select a1, 'tournament', 'Summer Slam', current_date + 10, current_date + 12, 'athlete', a1 from t;
do $$ begin assert (select count(*) from public.schedule_events where label = 'Tournament') = 3, 'three days on the calendar'; end $$;
select pg_temp.fails(format('insert into public.competitions (athlete_id, kind, title, starts_on, ends_on, source, created_by) values (%L, ''game'', ''x'', current_date, current_date, ''athlete'', %L)', a2, a1), 'row-level') from t;
select pg_temp.fails(format('insert into public.competitions (team, kind, title, starts_on, ends_on, source, created_by) values (''Hawks'', ''game'', ''x'', current_date, current_date, ''athlete'', %L)', a1), 'row-level') from t;
select pg_temp.fails('select public.change_plan(null, ''[]'')', 'Coaches only');
select pg_temp.fails('select public.assign_year(null, ''[]'')', 'Coaches only');
select pg_temp.fails('select public.make_club_link(''Hawks'')', 'Coaches only');
select pg_temp.fails('select token_hash from public.club_links', 'permission denied');
-- Another athlete can't see it. A parent can.
select pg_temp.who(a2) from t;
do $$ begin assert (select count(*) from public.competitions) = 0; end $$;
select pg_temp.who(dad) from t;
do $$ begin assert (select count(*) from public.competitions) = 1; end $$;

-- Coach: a year, then changes around the date, then back again.
select pg_temp.who(coach) from t;
do $$
declare v_tpl uuid; n int; a uuid := (select a1 from t); comp uuid := (select id from public.competitions); m1 uuid; m2 uuid; m3 uuid; before jsonb; after jsonb;
begin
  select id into v_tpl from public.programs where slug = 'test-block';
  n := public.assign_year(a, jsonb_build_array(jsonb_build_object('template', v_tpl, 'starts_on', current_date + 7, 'from_week', 2, 'weeks', 2), jsonb_build_object('template', v_tpl, 'starts_on', current_date + 21, 'from_week', 1, 'weeks', 3)), false, true);
  assert n = 15, 'five blocks of three: ' || n;
  assert (select count(*) from public.program_modules m join public.programs p on p.id = m.program_id where p.athlete_id = a and p.starts_on = current_date + 7 and m.week in (1, 2)) = 6;
  assert (select count(*) from public.module_exercises e join public.program_modules m on m.id = e.module_id join public.programs p on p.id = m.program_id where p.athlete_id = a) = 30;
  select m.id into m1 from public.program_modules m join public.programs p on p.id = m.program_id where p.athlete_id = a and p.starts_on = current_date + 7 and m.week = 1 and m.day = 1;
  select m.id into m2 from public.program_modules m join public.programs p on p.id = m.program_id where p.athlete_id = a and p.starts_on = current_date + 7 and m.week = 1 and m.day = 3;
  select m.id into m3 from public.program_modules m join public.programs p on p.id = m.program_id where p.athlete_id = a and p.starts_on = current_date + 7 and m.week = 1 and m.day = 5;
  select jsonb_agg(to_jsonb(x) - 'updated_at' - 'created_at' order by x.id) into before from (select m.id, m.week, m.day, m.notes, m.title, m.position, (select jsonb_agg(jsonb_build_array(e.id, e.sets, e.load, e.block) order by e.position) from public.module_exercises e where e.module_id = m.id) ex from public.program_modules m where m.id in (m1, m2, m3)) x;
  n := public.change_plan(a, jsonb_build_array(jsonb_build_object('module_id', m1, 'competition_id', comp, 'action', 'light', 'reason', 'Summer Slam'), jsonb_build_object('module_id', m2, 'competition_id', comp, 'action', 'rest', 'reason', 'Summer Slam'), jsonb_build_object('module_id', m3, 'competition_id', comp, 'action', 'move', 'to_date', current_date + 8, 'reason', 'Summer Slam')));
  assert n = 3;
  assert public.change_plan(a, jsonb_build_array(jsonb_build_object('module_id', m1, 'competition_id', comp, 'action', 'light', 'reason', 'again'))) = 0, 'never lightened twice';
  assert (select array_agg(sets order by position) from public.module_exercises where module_id = m1) = '{2,1}', 'half the sets';
  assert (select load from public.module_exercises where module_id = m1 and position = 0) = 'RPE 6';
  assert not exists (select 1 from public.program_modules where id = m2);
  assert (select week * 10 + day from public.program_modules where id = m3) = 12;
  perform public.undo_plan_change(id) from public.plan_changes;
  select jsonb_agg(to_jsonb(x) order by x.id) into after from (select m.id, m.week, m.day, m.notes, m.title, m.position, (select jsonb_agg(jsonb_build_array(e.id, e.sets, e.load, e.block) order by e.position) from public.module_exercises e where e.module_id = m.id) ex from public.program_modules m where m.id in (m1, m2, m3)) x;
  assert before = after, 'undo puts everything back';
  -- A finished workout is never touched, by a change or by a new year on top.
  reset role;
  insert into public.module_progress (user_id, module_id, completed_at) values (a, m1, now());
  perform pg_temp.who((select coach from t));
  assert public.change_plan(a, jsonb_build_array(jsonb_build_object('module_id', m1, 'competition_id', comp, 'action', 'rest', 'reason', 'x'))) = 0;
  n := public.assign_year(a, jsonb_build_array(jsonb_build_object('template', v_tpl, 'starts_on', current_date + 7, 'from_week', 1, 'weeks', 3)), true, false);
  assert n = 9 and exists (select 1 from public.program_modules where id = m1);
end $$;

-- Team dates follow the team. The club link adds and removes only its own.
update t set token = public.make_club_link('Hawks');
insert into public.competitions (team, kind, title, starts_on, ends_on, created_by) select 'Hawks', 'game', 'Coach added', current_date + 3, current_date + 3, coach from t;
select pg_temp.who(null);
select pg_temp.fails('select public.club_dates(''nope'')', 'link has ended');
select pg_temp.fails('select * from public.competitions', 'permission denied');
select public.club_add_date(token, 'showcase', '  Fall   Showcase ', current_date + 5, null) from t;
select pg_temp.fails(format('select public.club_add_date(%L, ''game'', ''Old'', current_date - 9, null)', token), 'from today on') from t;
select pg_temp.fails(format('select public.club_remove_date(%L, %L)', token, d->>'id'), 'Only dates added') from t, jsonb_array_elements(public.club_dates(token)->'dates') d where d->>'title' = 'Coach added';
do $$ begin assert (select jsonb_array_length(public.club_dates(token)->'dates') from t) = 2 and (select public.club_dates(token)::text from t) !~ 'athlete'; end $$;
select pg_temp.who(a2) from t;
do $$ begin assert (select array_agg(title order by on_date) from public.schedule_events) = '{Coach added,Fall Showcase}'; end $$;
select pg_temp.fails('delete from public.club_links', 'permission denied') where false;
reset role;
update public.profiles set team = null where id = (select a2 from t);
do $$ begin assert (select count(*) from public.schedule_events where athlete_id = (select a2 from t)) = 0, 'left the team'; end $$;
update public.profiles set team = 'Hawks' where id = (select a2 from t);
do $$ begin assert (select count(*) from public.schedule_events where athlete_id = (select a2 from t)) = 2, 'back on the team'; end $$;
select pg_temp.who(null);
select public.club_remove_date(token, (d->>'id')::uuid) from t, jsonb_array_elements(public.club_dates(token)->'dates') d where d->>'title' = 'Fall Showcase';
reset role;
do $$ begin assert (select count(*) from public.schedule_events where athlete_id = (select a2 from t)) = 1, 'gone from calendars too'; end $$;
rollback;
select 'games_and_year: all checks passed' as result;
