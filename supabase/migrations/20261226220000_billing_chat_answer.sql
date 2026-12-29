-- The chat's automatic answer about cancelling a plan still asked for 14 days' notice and an email.
-- Members can now cancel on the Billing page at any time, which is also what the Terms say.
do $$
declare
  f text := pg_get_functiondef('private.auto_reply_for(text)'::regprocedure);
  old text := 'You can cancel a monthly plan any time with 14 days'''' notice before your next billing date. Cancel by email or through the contact form on the website. Prepaid three-month plans run to the end of the three months.';
  new text := 'You can cancel a monthly plan any time. Tap Billing at the top of the app, then Cancel plan. You keep access through the end of the time you paid for. Prepaid three-month plans run to the end of the three months.';
begin
  if position(new in f) > 0 then return; end if;
  if position(old in f) = 0 then raise exception 'The cancelling answer has changed. Look at private.auto_reply_for before running this.'; end if;
  execute replace(f, old, new);
end $$;
