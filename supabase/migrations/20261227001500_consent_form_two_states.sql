-- In-person training happens in New Jersey and Maryland, so version 3 of the wording names both and says which state's law applies.
-- The rest is version 2 word for word, still a working draft that no attorney has reviewed. It is switched on only where version 2 was on.
do $$
declare
  v_body text; v_pair text[];
begin
  select body into strict v_body from public.agreement_documents where code = 'training-consent' and version = 2;
  foreach v_pair slice 1 in array array[
    ['This covers in-person sessions, club', 'This covers in-person sessions in New Jersey and Maryland, club'],
    ['To the fullest extent Maryland law allows,', 'To the fullest extent New Jersey and Maryland law allow,'],
    ['Maryland law applies to this form.', E'\n\n## Which state''s law applies\nFor in-person training, the law of the state where you train applies, New Jersey or Maryland. If you only train online, New Jersey law applies.']
  ] loop
    if position(v_pair[1] in v_body) = 0 then raise exception 'Version 2 does not contain: %', v_pair[1]; end if;
    v_body := replace(v_body, v_pair[1], v_pair[2]);
  end loop;
  v_body := replace(v_body, E'before you sign. \n\n', E'before you sign.\n\n');
  insert into public.agreement_documents (code, version, title, requires_guardian_under_18, is_active, body)
  select code, 3, title, requires_guardian_under_18, is_active, v_body from public.agreement_documents where code = 'training-consent' and version = 2;
  update public.agreement_documents set is_active = false where code = 'training-consent' and version = 2;
end $$;
