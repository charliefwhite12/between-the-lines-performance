-- Games, tournaments and showcases that training is planned around, and putting a whole year on a calendar at once.
-- One row in competitions is one event, for one athlete or for a whole team. A copy lands on each athlete's calendar
-- (schedule_events, one row per day), so every screen that already shows the calendar shows these too.

create table public.competitions (
  id uuid primary key default gen_random_uuid(),
  athlete_id uuid references public.profiles(id) on delete cascade,
  team text check (char_length(team) between 1 and 60),
  kind text not null check (kind in ('game', 'tournament', 'showcase')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  starts_on date not null,
  ends_on date not null,
  source text not null default 'coach' check (source in ('athlete', 'coach', 'club')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint competitions_one_owner check ((athlete_id is null) <> (team is null)),
  constraint competitions_length check (ends_on between starts_on and starts_on + 9)
);
create unique index competitions_athlete_once on public.competitions (athlete_id, starts_on, kind, lower(title)) where athlete_id is not null;
create unique index competitions_team_once on public.competitions (team, starts_on, kind, lower(title)) where team is not null;
create index competitions_created_by on public.competitions (created_by);

alter table public.schedule_events add column competition_id uuid references public.competitions(id) on delete cascade, add column label text check (char_length(label) <= 40);
create index schedule_events_competition on public.schedule_events (competition_id);

-- ---------- Who sees and changes them ----------
create function private.sees_team(p_team text) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.profiles p where p.team = p_team and (p.id = (select auth.uid()) or private.is_guardian_of(p.id)))
$$;
revoke all on function private.sees_team(text) from public, anon;
grant execute on function private.sees_team(text) to authenticated;

create function private.is_active_athlete() returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'client' and p.date_of_birth is not null and not p.is_suspended)
$$;
revoke all on function private.is_active_athlete() from public, anon;
grant execute on function private.is_active_athlete() to authenticated;

alter table public.competitions enable row level security;
revoke all on public.competitions from anon, authenticated;
grant select, insert, delete on public.competitions to authenticated;
create policy "competitions: read own, team, guardian or staff" on public.competitions for select to authenticated
  using ((select private.is_staff()) or athlete_id = (select auth.uid()) or private.is_guardian_of(athlete_id) or (team is not null and private.sees_team(team)));
create policy "competitions: athlete reports own, staff any" on public.competitions for insert to authenticated
  with check (created_by = (select auth.uid()) and ((select private.is_staff()) and source = 'coach'
    or athlete_id = (select auth.uid()) and source = 'athlete' and (select private.is_active_athlete())));
create policy "competitions: athlete removes own reports, staff any" on public.competitions for delete to authenticated
  using ((select private.is_staff()) or (athlete_id = (select auth.uid()) and source = 'athlete'));

-- ---------- Onto the calendars ----------
create function private.place_competition(p_competition uuid, p_athlete uuid, p_from date) returns void language sql security definer set search_path to '' as $$
  insert into public.schedule_events (athlete_id, on_date, kind, title, label, created_by, competition_id)
  select a.id, d::date, 'game', c.title, initcap(c.kind), c.created_by, c.id
    from public.competitions c
    join public.profiles a on a.role = 'client' and a.date_of_birth is not null and (a.id = c.athlete_id or a.team = c.team)
    cross join lateral generate_series(c.starts_on, c.ends_on, interval '1 day') d
   where (p_competition is null or c.id = p_competition) and (p_athlete is null or (a.id = p_athlete and c.team is not null)) and (p_from is null or d::date >= p_from)
$$;
revoke all on function private.place_competition(uuid, uuid, date) from public, anon, authenticated;

create function private.competition_added() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if (select count(*) from public.competitions c where c.ends_on >= current_date and (c.athlete_id = new.athlete_id or c.team = new.team)) > 150 then
    raise exception 'That''s a lot of dates. Remove a few old ones first.';
  end if;
  perform private.place_competition(new.id, null, null);
  return null;
end $$;
create trigger competitions_place after insert on public.competitions for each row execute function private.competition_added();

-- A team's dates follow whoever is on the team.
create function private.team_dates_follow() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.team is not distinct from old.team and (old.date_of_birth is null) = (new.date_of_birth is null) then return null; end if;
    delete from public.schedule_events e using public.competitions c
     where e.athlete_id = new.id and c.id = e.competition_id and c.team is not null and e.on_date >= current_date;
  end if;
  if new.team is not null then perform private.place_competition(null, new.id, current_date); end if;
  return null;
end $$;
create trigger profiles_team_dates after insert or update of team, date_of_birth on public.profiles for each row execute function private.team_dates_follow();

-- ---------- Changes made around those dates ----------
-- Every change keeps what the workout looked like before, so it can be put back when a game is called off.
create table public.plan_changes (
  id uuid primary key default gen_random_uuid(),
  athlete_id uuid not null references public.profiles(id) on delete cascade,
  module_id uuid not null, -- no foreign key: a workout that was taken off is gone from program_modules
  competition_id uuid references public.competitions(id) on delete set null,
  action text not null check (action in ('rest', 'light', 'move', 'keep')),
  title text not null,
  workout_date date not null,
  to_date date,
  reason text check (char_length(reason) <= 300),
  before jsonb,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
create index plan_changes_athlete on public.plan_changes (athlete_id, workout_date);
create index plan_changes_module on public.plan_changes (module_id);
create index plan_changes_competition on public.plan_changes (competition_id);
create index plan_changes_created_by on public.plan_changes (created_by);
alter table public.plan_changes enable row level security;
revoke all on public.plan_changes from anon, authenticated;
grant select on public.plan_changes to authenticated;
create policy "plan_changes: staff read" on public.plan_changes for select to authenticated using ((select private.is_staff()));

-- p_changes: [{ module_id, competition_id, action, to_date, reason }]. Returns how many were made.
-- A workout that was started, deleted or already changed the same way since the screen loaded is left alone.
create function public.change_plan(p_athlete uuid, p_changes jsonb) returns integer language plpgsql security definer set search_path to '' as $$
declare c record; m public.program_modules; v_start date; v_date date; v_gap int; n int := 0;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'Coaches only.' using errcode = '42501'; end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) > 300 then raise exception 'Too many changes at once.'; end if;
  for c in select * from jsonb_to_recordset(p_changes) x(module_id uuid, competition_id uuid, action text, to_date date, reason text) loop
    select pm.* into m from public.program_modules pm join public.programs p on p.id = pm.program_id where pm.id = c.module_id and p.athlete_id = p_athlete for update of pm;
    if not found or private.workout_started(m.id) then continue; end if;
    if not exists (select 1 from public.competitions k where k.id = c.competition_id) then continue; end if;
    if exists (select 1 from public.plan_changes x where x.module_id = m.id and (x.competition_id = c.competition_id and x.action = c.action or c.action = 'light' and x.action = 'light')) then continue; end if;
    select starts_on into v_start from public.programs where id = m.program_id;
    v_date := v_start + (m.week - 1) * 7 + m.day - 1;
    if c.action = 'move' then
      v_gap := c.to_date - v_start;
      if v_gap is null or v_gap < 0 or v_gap > 363 then continue; end if;
    end if;
    insert into public.plan_changes (athlete_id, module_id, competition_id, action, title, workout_date, to_date, reason, before, created_by)
    values (p_athlete, m.id, c.competition_id, c.action, m.title, v_date, case when c.action = 'move' then c.to_date end, left(c.reason, 300),
            case when c.action <> 'keep' then to_jsonb(m) || jsonb_build_object('exercises', (select coalesce(jsonb_agg(to_jsonb(e) order by e.position), '[]') from public.module_exercises e where e.module_id = m.id)) end, auth.uid());
    if c.action = 'rest' then
      delete from public.program_modules where id = m.id;
    elsif c.action = 'move' then
      update public.program_modules set week = v_gap / 7 + 1, day = v_gap % 7 + 1, notes = left('Moved: ' || c.reason || coalesce(E'\n' || notes, ''), 2000) where id = m.id;
    elsif c.action = 'light' then
      -- About half the sets, and no set harder than 4 reps left in the tank.
      update public.module_exercises set sets = ceil(sets / 2.0),
        load = case when substring(load from '^RPE (\d+)')::int > 6 then 'RPE 6' when load = 'Heavy' then 'Medium' when load in ('Hard', 'Challenging') then 'Easy to medium' else load end
       where module_id = m.id;
      update public.program_modules set notes = left('Lighter day: ' || c.reason || coalesce(E'\n' || notes, ''), 2000) where id = m.id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create function public.undo_plan_change(p_id uuid) returns void language plpgsql security definer set search_path to '' as $$
declare c public.plan_changes; b public.program_modules; v_program uuid;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'Coaches only.' using errcode = '42501'; end if;
  select * into c from public.plan_changes where id = p_id for update;
  if not found then raise exception 'That change is already undone.'; end if;
  if c.action <> 'keep' then
    if exists (select 1 from public.plan_changes x where x.module_id = c.module_id and x.action <> 'keep' and x.created_at > c.created_at) then raise exception 'This workout was changed again later. Undo the newer change first.'; end if;
    if private.workout_started(c.module_id) then raise exception 'That workout was already started, so it stays as it is.'; end if;
    b := jsonb_populate_record(null::public.program_modules, c.before);
    if c.action = 'rest' then
      select id into v_program from public.programs where id = b.program_id and athlete_id = c.athlete_id;
      if v_program is null then raise exception 'The program this workout came from was deleted, so it can''t be put back.'; end if;
      if exists (select 1 from public.program_modules where program_id = v_program and position = b.position) then
        select max(position) + 1 into b.position from public.program_modules where program_id = v_program;
      end if;
      insert into public.program_modules (id, program_id, position, title, content, week, day, kind, notes) values (b.id, b.program_id, b.position, b.title, b.content, b.week, b.day, b.kind, b.notes);
      insert into public.module_exercises (id, module_id, exercise_id, position, block, sets, reps, load, rest_seconds, tempo, notes)
      select e.id, b.id, e.exercise_id, e.position, e.block, e.sets, e.reps, e.load, e.rest_seconds, e.tempo, e.notes
        from jsonb_populate_recordset(null::public.module_exercises, c.before->'exercises') e join public.exercises x on x.id = e.exercise_id;
    else
      update public.program_modules set week = b.week, day = b.day, notes = b.notes where id = c.module_id;
      if c.action = 'light' then
        update public.module_exercises t set sets = e.sets, load = e.load from jsonb_populate_recordset(null::public.module_exercises, c.before->'exercises') e where t.id = e.id and t.module_id = c.module_id;
      end if;
    end if;
  end if;
  delete from public.plan_changes where id = c.id;
end $$;

-- ---------- A year at once ----------
-- p_blocks: [{ template, starts_on, from_week, weeks }], each starting where the last one ends. Returns how many workouts were added.
create function public.assign_year(p_athlete uuid, p_blocks jsonb, p_replace boolean default false, p_publish boolean default false) returns integer language plpgsql security definer set search_path to '' as $$
declare b record; v_new uuid; v_first date; v_last date; touched uuid[]; n int; total int := 0;
begin
  if not coalesce(private.is_staff(), false) then raise exception 'Coaches only.' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = p_athlete and role = 'client') then raise exception 'Athlete not found.'; end if;
  if jsonb_typeof(p_blocks) <> 'array' or jsonb_array_length(p_blocks) not between 1 and 30 then raise exception 'Pick at least one program.'; end if;
  if exists (select 1 from jsonb_to_recordset(p_blocks) x(template uuid, starts_on date, from_week int, weeks int)
              where x.starts_on is null or x.from_week is null or x.from_week < 1 or x.weeks is null or x.weeks not between 1 and 52
                 or not exists (select 1 from public.programs p where p.id = x.template and p.athlete_id is null)) then raise exception 'One of those programs was changed or deleted. Reload and try again.'; end if;
  select min(starts_on), max(starts_on + weeks * 7 - 1) into v_first, v_last from jsonb_to_recordset(p_blocks) x(starts_on date, weeks int);
  perform set_config('btl.skip_history', '1', true);
  if p_replace then
    with gone as (
      delete from public.program_modules m using public.programs p
       where p.id = m.program_id and p.athlete_id = p_athlete and not private.workout_started(m.id) and p.starts_on + (m.week - 1) * 7 + m.day - 1 between v_first and v_last
      returning m.program_id)
    select array_agg(distinct program_id) into touched from gone;
    delete from public.programs p where p.id = any(touched) and not exists (select 1 from public.program_modules m where m.program_id = p.id);
    delete from public.plan_changes where athlete_id = p_athlete and coalesce(to_date, workout_date) between v_first and v_last;
  end if;
  for b in select * from jsonb_to_recordset(p_blocks) x(template uuid, starts_on date, from_week int, weeks int) order by starts_on loop
    insert into public.programs (title, summary, athlete_id, source_program_id, starts_on, is_published, created_by)
    select title, summary, p_athlete, id, b.starts_on, p_publish, auth.uid() from public.programs where id = b.template returning id into v_new;
    with src as materialized (
      select m.*, gen_random_uuid() as nid, row_number() over (order by m.week, m.day, m.position) - 1 as pos
        from public.program_modules m where m.program_id = b.template and m.week between b.from_week and b.from_week + b.weeks - 1),
    mods as (
      insert into public.program_modules (id, program_id, position, title, content, week, day, kind, notes)
      select nid, v_new, pos, title, content, week - b.from_week + 1, day, kind, notes from src returning 1),
    rows as (
      insert into public.module_exercises (module_id, exercise_id, position, block, sets, reps, load, rest_seconds, tempo, notes)
      select s.nid, e.exercise_id, e.position, e.block, e.sets, e.reps, e.load, e.rest_seconds, e.tempo, e.notes from src s join public.module_exercises e on e.module_id = s.id returning 1)
    select count(*) into n from mods;
    if n = 0 then raise exception 'One of those programs has no workouts in the weeks you picked.'; end if;
    insert into public.prescriptions (user_id, program_id) values (p_athlete, v_new);
    perform private.note_assigned(v_new);
    total := total + n;
  end loop;
  perform set_config('btl.skip_history', '', true);
  return total;
end $$;

-- ---------- A link a club can use without an account ----------
-- Whoever has the link can add dates for that team and remove dates added through the link. It never shows athletes.
create table public.club_links (
  team text primary key check (char_length(team) between 1 and 60),
  token_hash text not null unique,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 year'
);
create index club_links_created_by on public.club_links (created_by);
alter table public.club_links enable row level security;
revoke all on public.club_links from anon, authenticated;
grant select (team, created_at, expires_at), delete on public.club_links to authenticated;
create policy "club_links: staff read" on public.club_links for select to authenticated using ((select private.is_staff()));
create policy "club_links: staff delete" on public.club_links for delete to authenticated using ((select private.is_staff()));

create function public.make_club_link(p_team text) returns text language plpgsql security definer set search_path to '' as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not coalesce(private.is_staff(), false) then raise exception 'Coaches only.' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where team = p_team union all select 1 from public.invites where team = p_team) then raise exception 'That team has no athletes yet.'; end if;
  insert into public.club_links (team, token_hash, created_by) values (p_team, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid())
  on conflict (team) do update set token_hash = excluded.token_hash, created_by = excluded.created_by, created_at = now(), expires_at = now() + interval '1 year';
  return v_token;
end $$;

create function private.club_of(p_token text) returns text language plpgsql stable security definer set search_path to '' as $$
declare v_team text;
begin
  select team into v_team from public.club_links where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and expires_at > now();
  if v_team is null then raise exception 'This link has ended. Ask Charlie for a new one.'; end if;
  return v_team;
end $$;
revoke all on function private.club_of(text) from public, anon, authenticated;

create function public.club_dates(p_token text) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_team text := private.club_of(p_token);
begin
  return jsonb_build_object('team', v_team, 'dates', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'title', c.title, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'mine', c.source = 'club') order by c.starts_on, c.title), '[]')
    from public.competitions c where c.team = v_team and c.ends_on >= current_date - 1));
end $$;

create function public.club_add_date(p_token text, p_kind text, p_title text, p_starts_on date, p_ends_on date) returns void language plpgsql security definer set search_path to '' as $$
declare v_team text := private.club_of(p_token);
begin
  if p_starts_on is null or p_starts_on < current_date - 1 or p_starts_on > current_date + 730 then raise exception 'Pick a date from today on.'; end if;
  insert into public.competitions (team, kind, title, starts_on, ends_on, source) values (v_team, p_kind, btrim(regexp_replace(p_title, '\s+', ' ', 'g')), p_starts_on, coalesce(p_ends_on, p_starts_on), 'club');
end $$;

create function public.club_remove_date(p_token text, p_id uuid) returns void language plpgsql security definer set search_path to '' as $$
declare v_team text := private.club_of(p_token);
begin
  delete from public.competitions where id = p_id and team = v_team and source = 'club';
  if not found then raise exception 'Only dates added with this link can be removed here.'; end if;
end $$;

revoke all on function public.change_plan(uuid, jsonb), public.undo_plan_change(uuid), public.assign_year(uuid, jsonb, boolean, boolean), public.make_club_link(text),
  public.club_dates(text), public.club_add_date(text, text, text, date, date), public.club_remove_date(text, uuid) from public, anon, authenticated;
grant execute on function public.change_plan(uuid, jsonb), public.undo_plan_change(uuid), public.assign_year(uuid, jsonb, boolean, boolean), public.make_club_link(text) to authenticated;
grant execute on function public.club_dates(text), public.club_add_date(text, text, text, date, date), public.club_remove_date(text, uuid) to anon, authenticated;
