# Consent form backend

- `migrations/20261226210000_consent_forms.sql`: the forms table, the rules for signing, and the check that stops an athlete's account being made without a signed form.
- `migrations/20261226213000_consent_form_both_sign.sql`: the athlete's signature next to the parent's, and version 2 of the wording.
- `functions/forms`: emails the form, shows it, saves the signatures, creates the account and emails the login. Deploy with JWT checking off, because people sign before they have an account. It uses the existing `GMAIL_APP_PASSWORD` secret.
- `tests/consent_forms.sql`: checks the rules inside a transaction and rolls back.

Putting it live, in this order: apply the migrations, deploy `forms`, deploy the site, then switch the form on:

```sql
update public.agreement_documents set is_active = true where code = 'training-consent' and version = 2;
```

Setting `is_active = false` turns the emails and the requirement off again. New wording goes in as a new version, because a version people have signed is locked. Turn the old version off when the new one goes on.
