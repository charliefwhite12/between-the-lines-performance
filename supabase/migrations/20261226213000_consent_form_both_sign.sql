-- Under 18, the athlete signs the consent form as well as the parent or guardian, and the parent's name is entered on its own.
-- Version 2 of the wording names the LLC. It replaces version 1, which nobody signed.
alter table public.consent_forms add column athlete_signature text check (char_length(athlete_signature) between 1 and 120);
alter table public.consent_forms add constraint consent_forms_athlete_signed check (signed_at is null or athlete_signature is not null);

create or replace function public.form_sign(p_hash text, p jsonb, p_ip_hash text, p_user_agent text) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  f public.consent_forms := private.open_form(p_hash); d public.agreement_documents := private.active_form(); i public.invites;
  squash constant text := '\s+'; mail constant text := '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  v_athlete text := btrim(regexp_replace(coalesce(p ->> 'athlete_name', ''), squash, ' ', 'g'));
  v_signer text := btrim(regexp_replace(coalesce(p ->> 'signer_name', ''), squash, ' ', 'g'));
  v_help text := btrim(regexp_replace(coalesce(p ->> 'emergency_name', ''), squash, ' ', 'g'));
  v_phone text := btrim(coalesce(p ->> 'emergency_phone', ''));
  v_email text := lower(btrim(coalesce(p ->> 'athlete_email', ''))); v_signer_email text := lower(btrim(coalesce(p ->> 'signer_email', '')));
  v_parent text := btrim(regexp_replace(coalesce(p ->> 'parent_name', ''), squash, ' ', 'g'));
  v_own text := btrim(regexp_replace(coalesce(p ->> 'athlete_signature', ''), squash, ' ', 'g'));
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
    if v_parent = '' or char_length(v_parent) > 120 then raise exception 'Enter the parent''s or guardian''s full name.' using errcode = 'P0001'; end if;
    if lower(v_parent) = lower(v_athlete) then raise exception 'The parent or guardian signs with their own name, not the athlete''s.' using errcode = 'P0001'; end if;
    if lower(v_own) <> lower(v_athlete) then raise exception 'The athlete signs with the same full name you entered for them.' using errcode = 'P0001'; end if;
    if lower(v_signer) <> lower(v_parent) then raise exception 'The parent or guardian signs with the same full name they entered.' using errcode = 'P0001'; end if;
  else
    v_rel := 'self'; v_signer_email := v_email; v_own := v_signer;
    if lower(v_signer) <> lower(v_athlete) then raise exception 'Sign with the same full name you entered for the athlete.' using errcode = 'P0001'; end if;
  end if;
  if v_signer !~ '\S+ \S+' or char_length(v_signer) > 120 then raise exception 'Type your full first and last name to sign.' using errcode = 'P0001'; end if;
  if v_help = '' or char_length(v_help) > 120 then raise exception 'Enter an emergency contact.' using errcode = 'P0001'; end if;
  if v_phone !~ '^[0-9+() .x-]{7,32}$' or char_length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then raise exception 'Enter a phone number for the emergency contact.' using errcode = 'P0001'; end if;

  update public.consent_forms set document_code = d.code, document_version = d.version, athlete_name = v_athlete, athlete_email = v_email, date_of_birth = v_dob,
    athlete_signature = v_own, signer_name = v_signer, signer_relationship = v_rel, signer_email = v_signer_email, emergency_name = v_help, emergency_phone = v_phone,
    signed_at = now(), ip_hash = left(p_ip_hash, 128), user_agent = left(p_user_agent, 512)
  where id = f.id;
  return jsonb_build_object('athlete_name', v_athlete, 'athlete_email', v_email, 'date_of_birth', v_dob, 'signer_name', v_signer, 'signer_email', v_signer_email, 'relationship', v_rel,
    'minor', v_minor, 'signed_on', to_char(now() at time zone 'America/New_York', 'FMMonth FMDD, YYYY'), 'title', d.title, 'version', d.version, 'body', d.body, 'invited', i.id is not null);
end $$;

-- Like version 1, a working draft that no attorney has reviewed. It is switched on only where version 1 was on.
insert into public.agreement_documents (code, version, title, requires_guardian_under_18, is_active, body)
select 'training-consent', 2, title, true, is_active, $body$This form is an agreement with Between The Lines Performance LLC ("Between the Lines", "we", "us"), a New Jersey limited liability company that provides strength and conditioning coaching. It is owned and run by Charlie White, MS, CSCS. Please read all of it before you sign. "You" means the athlete and, if the athlete is under 18, the parent or legal guardian who also signs.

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
The athlete and a parent or legal guardian both sign. The athlete signs to show that they have read this form and will follow it. The parent or legal guardian who signs confirms that they have the legal right to sign for the athlete. They consent to the athlete training, to the athlete having an online account, which is created when this form is submitted, and to us collecting and using the athlete's information as the Privacy Policy describes. They agree to this form for the athlete and for themselves, as far as the law allows.

## Signing online
Typing your name and pressing Sign has the same effect as signing on paper. We email a copy to keep, to the parent or guardian if the athlete is under 18. If you would rather sign on paper, or want a paper copy, email betweenthelinesperformance@gmail.com before you sign. Maryland law applies to this form.$body$ from public.agreement_documents where code = 'training-consent' and version = 1
on conflict (code, version) do nothing;
update public.agreement_documents set is_active = false where code = 'training-consent' and version = 1;
