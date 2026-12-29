-- Consent and liability form: emailed after a training inquiry, signed online, and required before an athlete's account can be made.
-- Nothing changes for anyone until a 'training-consent' document is switched on:
--   update public.agreement_documents set is_active = true where code = 'training-consent' and version = 1;
-- Setting is_active back to false turns the emails and the requirement off again. Signed forms are kept either way.

create table public.consent_forms (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  email text not null check (char_length(email) <= 254 and email = lower(email)), -- where the link was sent
  name text check (char_length(name) <= 120),
  inquiry_id uuid references public.inquiries (id) on delete set null,
  invite_id uuid references public.invites (id) on delete set null,
  athlete_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  emailed_at timestamptz,
  -- Filled in when it's signed, then locked.
  document_code text,
  document_version integer,
  athlete_name text check (char_length(athlete_name) between 1 and 120),
  athlete_email text check (char_length(athlete_email) <= 254 and athlete_email = lower(athlete_email)),
  date_of_birth date,
  signer_name text check (char_length(signer_name) between 1 and 120),
  signer_relationship text check (signer_relationship in ('self', 'parent', 'guardian')),
  signer_email text check (char_length(signer_email) <= 254 and signer_email = lower(signer_email)),
  emergency_name text check (char_length(emergency_name) between 1 and 120),
  emergency_phone text check (char_length(emergency_phone) between 7 and 32),
  signed_at timestamptz,
  ip_hash text check (char_length(ip_hash) <= 128),
  user_agent text check (char_length(user_agent) <= 512),
  foreign key (document_code, document_version) references public.agreement_documents (code, version),
  check (signed_at is null or num_nulls(document_code, document_version, athlete_name, athlete_email, date_of_birth, signer_name, signer_relationship, signer_email, emergency_name, emergency_phone) = 0)
);
create index consent_forms_email on public.consent_forms (email);
create index consent_forms_athlete_email on public.consent_forms (athlete_email) where signed_at is not null;
create index consent_forms_inquiry on public.consent_forms (inquiry_id);
create index consent_forms_invite on public.consent_forms (invite_id);
create index consent_forms_athlete on public.consent_forms (athlete_id);

alter table public.consent_forms enable row level security;
revoke all on public.consent_forms from anon, authenticated;
grant select on public.consent_forms to authenticated;
grant all on public.consent_forms to service_role;
create policy "consent_forms: staff or own read" on public.consent_forms for select to authenticated
  using ((select private.is_staff()) or athlete_id = (select auth.uid()) or (select private.is_guardian_of(athlete_id)));

-- A signed form is a permanent record. Only its links to an invite, account or inquiry can change.
create function private.lock_signed_form() returns trigger language plpgsql set search_path to '' as $$
begin
  if old.signed_at is not null
     and to_jsonb(new) - '{invite_id,athlete_id,inquiry_id}'::text[] is distinct from to_jsonb(old) - '{invite_id,athlete_id,inquiry_id}'::text[] then
    raise exception 'A signed form can''t be changed.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger consent_forms_lock before update on public.consent_forms for each row execute function private.lock_signed_form();

-- The words someone signed can't be changed afterwards. New wording goes in as a new version.
create function private.lock_signed_document() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if (new.title, new.body, new.code, new.version) is distinct from (old.title, old.body, old.code, old.version)
     and (exists (select 1 from public.consent_forms where document_code = old.code and document_version = old.version)
       or exists (select 1 from public.agreement_signatures where document_code = old.code and document_version = old.version)) then
    raise exception 'People have signed this version. Add a new version instead.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger agreement_documents_lock before update on public.agreement_documents for each row execute function private.lock_signed_document();

create function private.active_form() returns public.agreement_documents language sql stable security definer set search_path to '' as $$
  select d from public.agreement_documents d where d.code = 'training-consent' and d.is_active order by d.version desc limit 1
$$;

-- Is there a signed form for this athlete? Always yes while no form is switched on. Under 18, only a parent's or guardian's signature counts.
create function private.form_on_file(p_email text, p_dob date) returns boolean language sql stable security definer set search_path to '' as $$
  select (private.active_form()).code is null or exists (
    select 1 from public.consent_forms f
    where f.signed_at is not null and f.document_code = 'training-consent'
      and (f.athlete_email = lower(p_email)
        or f.invite_id in (select i.id from public.invites i where i.email = lower(p_email) and i.purpose = 'invite' and i.athlete_invite_id is null))
      and (p_dob <= current_date - interval '18 years' or f.signer_relationship <> 'self'))
$$;

-- The gate itself: no athlete account is ever created without a signed form, whatever the website or the accounts service does.
create function private.require_signed_form() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.role = 'client' and new.date_of_birth is not null and not private.form_on_file(new.email, new.date_of_birth) then
    raise exception 'The consent form has to be signed first.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger profiles_require_form before insert on public.profiles for each row execute function private.require_signed_form();

create function private.link_signed_form() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.role = 'client' and new.date_of_birth is not null then
    update public.consent_forms f set athlete_id = new.id
     where f.signed_at is not null and f.athlete_id is null
       and (f.athlete_email = lower(new.email)
         or f.invite_id in (select i.id from public.invites i where i.email = lower(new.email) and i.purpose = 'invite' and i.athlete_invite_id is null));
  end if;
  return null;
end $$;
create trigger profiles_link_form after insert on public.profiles for each row execute function private.link_signed_form();

-- A form signed before the athlete was added stays with their invite, even if the email is corrected later.
create function private.keep_form_with_invite() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  update public.consent_forms set invite_id = new.id where athlete_email = new.email and signed_at is not null and invite_id is null and athlete_id is null;
  return null;
end $$;
create trigger invites_keep_form after insert on public.invites for each row
  when (new.purpose = 'invite' and new.role = 'client' and new.athlete_invite_id is null) execute function private.keep_form_with_invite();

-- Contact page: someone interested in training gets the form by email. The inquiry itself must always go through.
-- The forms service does the sending. It only accepts a link that is stored here and hasn't been emailed yet.
create function private.send_form_after_inquiry() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_token text; v_email text := lower(new.email);
begin
  if (private.active_form()).code is null
     or v_email !~ '^[a-z0-9_%+''-]+(\.[a-z0-9_%+''-]+)*@([a-z0-9-]+\.)+[a-z]{2,}$'
     or exists (select 1 from public.consent_forms where email = v_email and (signed_at is not null or created_at > now() - interval '1 day')) then
    return null;
  end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.consent_forms (token_hash, email, name, inquiry_id)
  values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_email, new.name, new.id);
  perform net.http_post(url := 'https://enlpcdiroggufbimkdxd.supabase.co/functions/v1/forms',
    headers := '{"Content-Type": "application/json"}'::jsonb, body := jsonb_build_object('action', 'send', 'token', v_token), timeout_milliseconds := 30000);
  return null;
exception when others then
  raise warning 'consent form not sent: %', sqlerrm;
  return null;
end $$;
create trigger inquiries_send_form after insert on public.inquiries for each row
  when (new.category in ('program', 'subscription')) execute function private.send_form_after_inquiry();

-- ---------- Called by the forms service only ----------

create function private.open_form(p_hash text) returns public.consent_forms language plpgsql security definer set search_path to '' as $$
declare f public.consent_forms;
begin
  select * into f from public.consent_forms where token_hash = p_hash for update;
  if not found then raise exception 'This link isn''t valid. Ask Charlie for a new one.' using errcode = 'P0001'; end if;
  if f.signed_at is null and f.expires_at < now() then raise exception 'This link has expired. Ask Charlie for a new one.' using errcode = 'P0001'; end if;
  return f;
end $$;

-- Marks a form as emailed, once. Returns nothing if it already was, so a link can't be used to send mail twice.
create function public.form_claim_email(p_hash text) returns jsonb language sql security definer set search_path to '' as $$
  update public.consent_forms set emailed_at = now()
   where token_hash = p_hash and emailed_at is null and signed_at is null and expires_at > now()
  returning jsonb_build_object('id', id, 'email', email, 'name', name)
$$;

create function public.form_peek(p_hash text) returns jsonb language plpgsql security definer set search_path to '' as $$
declare f public.consent_forms := private.open_form(p_hash); d public.agreement_documents; i public.invites;
begin
  if f.signed_at is not null then return jsonb_build_object('signed', true, 'athlete_name', f.athlete_name); end if;
  d := private.active_form();
  if d.code is null then raise exception 'This form isn''t open right now. Contact Charlie.' using errcode = 'P0001'; end if;
  select * into i from public.invites where id = f.invite_id;
  return jsonb_build_object('signed', false, 'title', d.title, 'body', d.body, 'version', d.version, 'email', f.email, 'name', f.name,
    -- Someone already added by Charlie: these are fixed, so the form matches the account.
    'athlete', case when i.id is not null then jsonb_build_object('name', i.full_name, 'email', i.email, 'date_of_birth', i.date_of_birth) end);
end $$;

create function public.form_sign(p_hash text, p jsonb, p_ip_hash text, p_user_agent text) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  f public.consent_forms := private.open_form(p_hash); d public.agreement_documents := private.active_form(); i public.invites;
  squash constant text := '\s+'; mail constant text := '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  v_athlete text := btrim(regexp_replace(coalesce(p ->> 'athlete_name', ''), squash, ' ', 'g'));
  v_signer text := btrim(regexp_replace(coalesce(p ->> 'signer_name', ''), squash, ' ', 'g'));
  v_help text := btrim(regexp_replace(coalesce(p ->> 'emergency_name', ''), squash, ' ', 'g'));
  v_phone text := btrim(coalesce(p ->> 'emergency_phone', ''));
  v_email text := lower(btrim(coalesce(p ->> 'athlete_email', ''))); v_signer_email text := lower(btrim(coalesce(p ->> 'signer_email', '')));
  v_rel text := p ->> 'relationship'; v_dob date; v_minor boolean;
begin
  if f.signed_at is not null then raise exception 'This form is already signed.' using errcode = 'P0001'; end if;
  if d.code is null then raise exception 'This form isn''t open right now. Contact Charlie.' using errcode = 'P0001'; end if;
  if (p ->> 'version') is distinct from d.version::text then raise exception 'The form was updated. Reload the page and read it again.' using errcode = 'P0001'; end if;
  if (p -> 'agree') is distinct from 'true'::jsonb or (p -> 'esign') is distinct from 'true'::jsonb then raise exception 'Tick both boxes to sign.' using errcode = 'P0001'; end if;

  select * into i from public.invites where id = f.invite_id;
  if i.id is not null then v_email := i.email; v_dob := i.date_of_birth;
  else
    begin v_dob := (p ->> 'date_of_birth')::date; exception when others then v_dob := null; end;
  end if;
  if v_athlete = '' or char_length(v_athlete) > 120 then raise exception 'Enter the athlete''s full name.' using errcode = 'P0001'; end if;
  if v_dob is null or v_dob > current_date - interval '5 years' or v_dob < current_date - interval '100 years' then raise exception 'Enter the athlete''s date of birth.' using errcode = 'P0001'; end if;
  if v_email !~ mail or char_length(v_email) > 254 then raise exception 'Enter a valid email for the athlete.' using errcode = 'P0001'; end if;
  v_minor := v_dob > current_date - interval '18 years';
  if v_minor then
    if v_rel is null or v_rel not in ('parent', 'guardian') then raise exception 'A parent or legal guardian has to sign for an athlete under 18.' using errcode = 'P0001'; end if;
    if v_signer_email !~ mail or char_length(v_signer_email) > 254 then raise exception 'Enter a valid email for the parent or guardian.' using errcode = 'P0001'; end if;
    if v_signer_email = v_email then raise exception 'The parent needs a different email from the athlete.' using errcode = 'P0001'; end if;
    if lower(v_signer) = lower(v_athlete) then raise exception 'The parent or guardian signs with their own name, not the athlete''s.' using errcode = 'P0001'; end if;
  else
    v_rel := 'self'; v_signer_email := v_email;
    if lower(v_signer) <> lower(v_athlete) then raise exception 'Sign with the same full name you entered for the athlete.' using errcode = 'P0001'; end if;
  end if;
  if v_signer !~ '\S+ \S+' or char_length(v_signer) > 120 then raise exception 'Type your full first and last name to sign.' using errcode = 'P0001'; end if;
  if v_help = '' or char_length(v_help) > 120 then raise exception 'Enter an emergency contact.' using errcode = 'P0001'; end if;
  if v_phone !~ '^[0-9+() .x-]{7,32}$' or char_length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then raise exception 'Enter a phone number for the emergency contact.' using errcode = 'P0001'; end if;

  update public.consent_forms set document_code = d.code, document_version = d.version, athlete_name = v_athlete, athlete_email = v_email, date_of_birth = v_dob,
    signer_name = v_signer, signer_relationship = v_rel, signer_email = v_signer_email, emergency_name = v_help, emergency_phone = v_phone,
    signed_at = now(), ip_hash = left(p_ip_hash, 128), user_agent = left(p_user_agent, 512)
  where id = f.id;
  return jsonb_build_object('athlete_name', v_athlete, 'athlete_email', v_email, 'signer_name', v_signer, 'signer_email', v_signer_email, 'relationship', v_rel,
    'minor', v_minor, 'signed_on', to_char(now() at time zone 'America/New_York', 'FMMonth FMDD, YYYY'), 'title', d.title, 'version', d.version, 'body', d.body, 'invited', i.id is not null);
end $$;

-- Someone Charlie added directly opens their setup link before signing. Gives them the form, tied to that athlete.
create function public.form_start(p_invite_hash text, p_hash text) returns boolean language plpgsql security definer set search_path to '' as $$
declare v public.invites; a public.invites;
begin
  select * into v from public.invites where token_hash = p_invite_hash and purpose = 'invite' and role = 'client' and used_at is null and expires_at > now();
  if not found then raise exception 'This link isn''t valid. Ask Charlie for a new one.' using errcode = 'P0001'; end if;
  a := v;
  if v.athlete_invite_id is not null then select * into a from public.invites where id = v.athlete_invite_id for update; end if;
  if a.used_at is not null or private.form_on_file(a.email, a.date_of_birth) then return false; end if;
  if v.athlete_invite_id is null and a.date_of_birth > current_date - interval '18 years' then
    raise exception 'A parent or guardian has to sign the consent form, using the link in their own email.' using errcode = 'P0001';
  end if;
  delete from public.consent_forms where invite_id = a.id and signed_at is null;
  insert into public.consent_forms (token_hash, email, name, invite_id, emailed_at) values (p_hash, v.email, v.full_name, a.id, now());
  return true;
end $$;

-- A fresh link for a form that hasn't been signed. The old link stops working.
create function public.form_renew(p_id uuid, p_hash text) returns boolean language plpgsql security definer set search_path to '' as $$
begin
  update public.consent_forms set token_hash = p_hash, emailed_at = null, expires_at = now() + interval '30 days' where id = p_id and signed_at is null;
  if not found then raise exception 'That form is already signed.' using errcode = 'P0001'; end if;
  return true;
end $$;

-- For the setup page: does this link's athlete still have to sign?
create function public.form_needed(p_invite_hash text) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((select a.used_at is null and not private.form_on_file(a.email, a.date_of_birth)
    from public.invites v join public.invites a on a.id = coalesce(v.athlete_invite_id, v.id)
    where v.token_hash = p_invite_hash and v.role = 'client' and v.purpose = 'invite' and v.used_at is null), false)
$$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
    and p.proname in ('form_claim_email', 'form_peek', 'form_sign', 'form_start', 'form_renew', 'form_needed', 'open_form', 'active_form', 'form_on_file',
                      'lock_signed_form', 'lock_signed_document', 'require_signed_form', 'link_signed_form', 'keep_form_with_invite', 'send_form_after_inquiry') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f::text !~ '^private\.' then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
end $$;

-- Version 1 of the wording: a working draft, not reviewed by an attorney, and switched off.
insert into public.agreement_documents (code, version, title, requires_guardian_under_18, is_active, body) values ('training-consent', 1, 'Training consent and liability form', true, false, $body$This form is an agreement with Between the Lines Performance ("Between the Lines", "we", "us"), a strength and conditioning business owned and run by Charlie White, MS, CSCS, in Maryland. Please read all of it before you sign. "You" means the athlete and, if the athlete is under 18, the parent or legal guardian who signs.

## Consent to train
You agree to take part in strength, speed and conditioning training with Between the Lines. This covers in-person sessions, club and team training, and remote programs done through the athlete account. Taking part is your choice, and you can stop at any time.

## The risks
Training is physically demanding and carries a real risk of injury, even when everything is done properly. The risks include:
- muscle strains, sprains, cuts, bruises and fractures
- injuries from falls, dropped or failing equipment, or contact with other people
- heat illness and dehydration
- heart problems, including cardiac arrest
- in rare cases, permanent disability or death

You understand these risks and accept them.

## Training on your own
Remote workouts are done without a coach watching. You are responsible for a safe space, safe equipment, a spotter when one is needed, and loads you can control with good form. If something hurts, stop and message your coach. If an athlete is under 18, the parent or guardian is responsible for supervising remote training.

## Health
- You have no medical condition that makes training unsafe, or a doctor has cleared you to train.
- You will tell us about any injury, surgery, concussion, condition or medication that could affect training, before training starts and whenever something changes.
- Coaching is not medical care. We don't diagnose or treat injuries.

## Emergencies
If there is an emergency at an in-person session, we may give first aid, call 911 and contact the emergency contact you list. You agree to emergency medical care if you can't be reached in time, and you are responsible for its cost.

## Release of liability
To the fullest extent Maryland law allows, you release Between the Lines, Charlie White and anyone coaching for Between the Lines from claims for injury, loss or damage that come from training, INCLUDING CLAIMS BASED ON THEIR ORDINARY NEGLIGENCE.

This does not release anyone from gross negligence, reckless or intentional harm, or any claim that the law does not allow you to give up. If part of this form can't be enforced, the rest still applies.

## Athletes under 18
The parent or legal guardian who signs confirms that they have the legal right to sign for the athlete. They consent to the athlete training, to the athlete having an online account, and to us collecting and using the athlete's information as the Privacy Policy describes. They agree to this form for the athlete and for themselves, as far as the law allows.

## Signing online
Typing your name and pressing Sign has the same effect as signing on paper. We email you a copy to keep. If you would rather sign on paper, or want a paper copy, email betweenthelinesperformance@gmail.com before you sign. Maryland law applies to this form.$body$)
on conflict (code, version) do nothing;
