-- Checks the consent form rules. Runs inside a transaction and leaves nothing behind.
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/consent_forms.sql
begin;
create function pg_temp.h(t text) returns text language sql as $$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;
create function pg_temp.fails(q text, want text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm not ilike '%' || want || '%' then raise exception 'wrong error for %: %', q, sqlerrm; end if;
    return;
  end;
  raise exception 'should have failed: %', q;
end $$;
create function pg_temp.good(extra jsonb default '{}') returns jsonb language sql as $$
  select '{"version":"2","agree":true,"esign":true,"athlete_name":"Test Adult","athlete_email":"Adult@Example.com","date_of_birth":"2000-01-02","relationship":"self","signer_name":"test  adult","emergency_name":"Pat Kin","emergency_phone":"(410) 555-0100"}'::jsonb || extra $$;
create function pg_temp.kid(extra jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.good(jsonb_build_object('athlete_name','Test Kid','athlete_email','kid@example.com','date_of_birth',(current_date - interval '15 years')::date,'relationship','parent','athlete_signature','test  kid','parent_name','Pat Kid','signer_name','pat kid','signer_email','pat@example.com') || extra) $$;
create function pg_temp.inquire(e text, c text default 'program') returns void language sql as $$
  insert into public.inquiries (name, email, category, subject, message) values ('Someone', e, c::public.inquiry_category, 's', 'message here') $$;

-- Switched off: no form goes out and accounts work as before.
update public.agreement_documents set is_active = false where code = 'training-consent';
select pg_temp.inquire('off@example.com');
do $$ begin
  assert not exists (select 1 from public.consent_forms where email = 'off@example.com'), 'off: nothing sent';
  assert private.form_on_file('off@example.com', '2000-01-01'), 'off: not required';
end $$;

update public.agreement_documents set is_active = true where code = 'training-consent' and version = 2;

-- Switched on: only training topics, once a day per address, and never to a strange address.
select pg_temp.inquire('Ask@Example.com'); select pg_temp.inquire('ask@example.com'); select pg_temp.inquire('bill@example.com', 'billing'); select pg_temp.inquire('a,b@example.com');
do $$ begin
  assert (select count(*) from public.consent_forms where email = 'ask@example.com') = 1, 'one form a day';
  assert not exists (select 1 from public.consent_forms where email in ('bill@example.com', 'a,b@example.com')), 'no form';
end $$;

-- Each link emails once.
insert into public.consent_forms (token_hash, email, name) values (pg_temp.h('a'), 'adult@example.com', 'Test Adult'), (pg_temp.h('k'), 'kid@example.com', 'Test Kid'), (pg_temp.h('w'), 'w@example.com', 'W');
insert into public.consent_forms (token_hash, email, expires_at) values (pg_temp.h('old'), 'old@example.com', now() - interval '1 day');
do $$ begin
  assert public.form_claim_email(pg_temp.h('a')) ->> 'email' = 'adult@example.com', 'claimed';
  assert public.form_claim_email(pg_temp.h('a')) is null, 'only once';
  assert public.form_claim_email(pg_temp.h('nope')) is null, 'unknown link';
end $$;

-- What can't be signed.
select pg_temp.fails($q$select public.form_peek(pg_temp.h('nope'))$q$, 'isn''t valid');
select pg_temp.fails($q$select public.form_peek(pg_temp.h('old'))$q$, 'expired');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('a'), pg_temp.good('{"version":"1"}'), null, null)$q$, 'updated');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('a'), pg_temp.good('{"agree":false}'), null, null)$q$, 'both boxes');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('a'), pg_temp.good('{"esign":"true"}'), null, null)$q$, 'both boxes');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('a'), pg_temp.good('{"signer_name":"Other Person"}'), null, null)$q$, 'same full name');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('a'), pg_temp.good('{"date_of_birth":"2000-02-31"}'), null, null)$q$, 'date of birth');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('a'), pg_temp.good('{"emergency_phone":"-------"}'), null, null)$q$, 'phone');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('k'), pg_temp.kid('{"relationship":"self"}'), null, null)$q$, 'parent or legal guardian');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('k'), pg_temp.kid('{"parent_name":"Test Kid","signer_name":"Test Kid"}'), null, null)$q$, 'own name');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('k'), pg_temp.kid('{"parent_name":""}'), null, null)$q$, 'guardian''s full name');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('k'), pg_temp.kid('{"athlete_signature":""}'), null, null)$q$, 'athlete signs');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('k'), pg_temp.kid('{"signer_name":"Other Person"}'), null, null)$q$, 'they entered');
select pg_temp.fails($q$select public.form_sign(pg_temp.h('k'), pg_temp.kid('{"signer_email":"KID@example.com"}'), null, null)$q$, 'different email');

-- No signed form, no account. A signed one opens the door and is tied to the account.
select pg_temp.fails($q$insert into public.profiles (id, email, date_of_birth) values (gen_random_uuid(), 'adult@example.com', '2000-01-02')$q$, 'signed first');
select public.form_sign(pg_temp.h('a'), pg_temp.good(), 'iphash', 'agent');
select public.form_sign(pg_temp.h('k'), pg_temp.kid(), null, null);
select pg_temp.fails($q$select public.form_sign(pg_temp.h('a'), pg_temp.good(), null, null)$q$, 'already signed');
insert into public.profiles (id, email, date_of_birth) values ('00000000-0000-0000-0000-00000000000a', 'adult@example.com', '2000-01-02');
insert into public.profiles (id, email) values ('00000000-0000-0000-0000-00000000000b', 'pat@example.com'); -- a parent needs no form of their own
do $$ begin
  assert (select athlete_id from public.consent_forms where token_hash = pg_temp.h('a')) = '00000000-0000-0000-0000-00000000000a', 'linked';
  assert private.form_on_file('kid@example.com', (current_date - interval '15 years')::date), 'kid with parent';
  assert not private.form_on_file('adult@example.com', (current_date - interval '15 years')::date), 'an adult signature never covers a minor';
end $$;

-- Added by the coach without signing first.
insert into public.invites (id, email, full_name, date_of_birth, token_hash) values ('00000000-0000-0000-0000-0000000000a1', 'new@example.com', 'New Minor', (current_date - interval '14 years')::date, pg_temp.h('inv-kid')), ('00000000-0000-0000-0000-0000000000a3', 'kid@example.com', 'Test Kid', (current_date - interval '15 years')::date, pg_temp.h('inv-signed'));
insert into public.invites (email, full_name, athlete_invite_id, token_hash) values ('mom@example.com', 'New Mom', '00000000-0000-0000-0000-0000000000a1', pg_temp.h('inv-mom'));
do $$ begin
  assert public.form_needed(pg_temp.h('inv-mom')) and public.form_needed(pg_temp.h('inv-kid')), 'needed';
  assert not public.form_needed(pg_temp.h('inv-signed')) and not public.form_needed(pg_temp.h('nope')), 'not needed';
  assert (select invite_id from public.consent_forms where token_hash = pg_temp.h('k')) = '00000000-0000-0000-0000-0000000000a3', 'kept with the invite';
  update public.invites set email = 'fixed@example.com' where id = '00000000-0000-0000-0000-0000000000a3';
  assert not public.form_needed(pg_temp.h('inv-signed')), 'still counts after the email is corrected';
end $$;
select pg_temp.fails($q$select public.form_start(pg_temp.h('inv-kid'), pg_temp.h('x'))$q$, 'parent or guardian');
select public.form_start(pg_temp.h('inv-mom'), pg_temp.h('mom'));
-- The athlete's email and birthday come from the coach, whatever is typed.
select public.form_sign(pg_temp.h('mom'), pg_temp.kid('{"athlete_name":"New Minor","date_of_birth":"1990-01-01","athlete_email":"else@example.com","athlete_signature":"New Minor","parent_name":"New Mom","signer_name":"New Mom","signer_email":"mom@example.com"}'), null, null);
do $$ begin
  assert (select athlete_email = 'new@example.com' and date_of_birth > current_date - interval '15 years' from public.consent_forms where token_hash = pg_temp.h('mom')), 'fixed details';
  assert not public.form_needed(pg_temp.h('inv-mom')), 'done';
end $$;

-- Signed forms and signed wording are locked.
select pg_temp.fails($q$update public.consent_forms set signer_name = 'x' where token_hash = pg_temp.h('a')$q$, 'can''t be changed');
select pg_temp.fails($q$update public.agreement_documents set body = 'x' where code = 'training-consent' and version = 2$q$, 'new version');
select pg_temp.fails($q$select public.form_renew((select id from public.consent_forms where token_hash = pg_temp.h('a')), 'x')$q$, 'already signed');

-- Visitors and signed-in athletes can't reach the forms or the functions behind them.
set local role anon;
select pg_temp.fails('select * from public.consent_forms', 'permission denied');
select pg_temp.fails($q$select public.form_peek('x')$q$, 'permission denied');
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b"}', true);
set local role authenticated;
do $$ begin assert (select count(*) from public.consent_forms) = 0, 'someone else''s forms stay hidden'; end $$;
select pg_temp.fails($q$update public.consent_forms set name = 'x'$q$, 'permission denied');
select pg_temp.fails($q$select public.form_sign('x', '{}', null, null)$q$, 'permission denied');
reset role;
rollback;
\echo consent form rules: all passed
