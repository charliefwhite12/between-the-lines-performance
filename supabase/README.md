# Consent form backend

- `migrations/20261226210000_consent_forms.sql`: the forms table, the rules for signing, and the check that stops an athlete's account being made without a signed form.
- `migrations/20261226213000_consent_form_both_sign.sql`: the athlete's signature next to the parent's, and version 2 of the wording.
- `migrations/20261227001500_consent_form_two_states.sql`: version 3 of the wording, which names New Jersey and Maryland.
- `functions/forms`: emails the paperwork, shows the form, saves the signatures, emails the signed PDF to Charlie and the signer, creates the account, then emails the link to create a password. The words and look of the emails are in `mail.ts`, the PDFs in `pdf.ts`. Deploy with JWT checking off, because people sign before they have an account. It uses the existing `GMAIL_APP_PASSWORD` secret.
- `tests/consent_forms.sql`: checks the rules inside a transaction and rolls back.

Putting it live, in this order: apply the migrations, deploy `forms`, deploy the site, then switch the form on:

```sql
update public.agreement_documents set is_active = true where code = 'training-consent' and version = 3;
```

Setting `is_active = false` turns the emails and the requirement off again. New wording goes in as a new version, because a version people have signed is locked. Turn the old version off when the new one goes on.

To send practice copies of all five onboarding emails, use an unsigned form that belongs to the address they should go to:

```sql
with t as (select encode(extensions.gen_random_bytes(32), 'hex') as token),
  r as (select token, public.form_renew('<form id>', encode(sha256(convert_to(token, 'UTF8')), 'hex')) from t)
select net.http_post(url := 'https://enlpcdiroggufbimkdxd.supabase.co/functions/v1/forms', headers := '{"Content-Type": "application/json"}'::jsonb,
  body := jsonb_build_object('action', 'practice', 'token', token), timeout_milliseconds := 60000) from r;
```

# Billing backend

- `functions/billing`: what the Billing page shows, cancelling a plan, taking a cancellation back, the link for changing a card, and Stripe's messages about plans. Deploy with JWT checking off: Stripe calls it without a session, and the function checks Stripe's signature or the member's session itself.
- `migrations/20261226220000_billing_chat_answer.sql`: the chat's automatic answer about cancelling now points to the Billing page.
- `tests/billing.test.mjs` (repo root): the rules, against a pretend Stripe.

Until Stripe is connected, the page says there's no plan. To connect it:

1. In Supabase, under Edge Functions, Secrets, add `STRIPE_SECRET_KEY`.
2. In Stripe, add a webhook to `https://enlpcdiroggufbimkdxd.supabase.co/functions/v1/billing/stripe` for `checkout.session.completed` and every `customer.subscription.*` event. Save its signing secret in Supabase as `STRIPE_WEBHOOK_SECRET`.
3. Buy a plan in Stripe's test mode and cancel it on the page before taking real payments.

A new plan is matched to an account by `metadata.user_id` on the plan, then the checkout's `client_reference_id`, then the payer's email. Pausing or deleting an athlete in the app does not stop their plan in Stripe.
