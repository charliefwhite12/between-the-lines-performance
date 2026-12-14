# Between the Lines Performance: website + back end (Supabase + Cloudflare, free tiers)

This is a back-end for client accounts. It controls which clients can see which prescribed programs, saves their progress, stores subscription status and collects customer inquiries. Cloudflare protects the sign-in and form endpoints in front of it. It runs entirely on the **Supabase Free** and **Cloudflare Free** plans.

```
Browser ──OAuth (PKCE)──────────────────────────────► Supabase Auth ─┐
   │                                                                  │ access-token hook:
   ├─password login / signup / reset / inquiry─► Cloudflare Worker ───┤  lockout + suspension
   │      (WAF, rate-limit rule, Bot Fight Mode,  │ Turnstile, per-IP  │
   │       Turnstile, Rate Limiting binding)      │ limits, lockouts   ▼
   └─data reads/writes (user JWT) ────────────────────────────► Postgres + RLS
```

## What's in here
| Path | Purpose |
|---|---|
| `site/` | The Between the Lines website: Home, About, Contact (inquiry form) and Sign in (Google + email, shows prescribed programs). Static files; host free on Cloudflare Pages. |
| `site/assets/js/config.js` | Public settings: set `gatewayUrl` after deploying the Worker |
| `supabase/migrations/…_core_schema.sql` | Tables, roles (client/coach/admin), RLS policies, access rules |
| `supabase/migrations/…_auth_guard.sql` | Login lockouts, IP blocks, Custom Access Token hook |
| `supabase/migrations/…_exercises_and_billing.sql` | Exercise library, workouts inside program modules, Stripe plans/customers/events |
| `supabase/seed/exercises.sql` | Optional starter library of 31 exercises |
| `supabase/config.toml` | Auth settings: OAuth, CAPTCHA, password policy, token lifetimes, rate limits |
| `supabase/tests/` | SQL tests for the security rules (run against plain Postgres) |
| `worker/` | Cloudflare Worker gateway, with tests: auth, inquiries, Stripe billing, platform config |
| `../docs/MOBILE-WEB-RULES.md` | Phone vs. desktop layout rules and app-screen ↔ web-page map (served at `/v1/config`) |
| `cloudflare/SECURITY-SETUP.md` | Free-plan dashboard settings: WAF, rate-limit rule, Turnstile, TLS |
| `examples/client.ts` | How the front end signs in, reads programs, saves progress and sends inquiries |

## Data model
- **profiles**: one per user, created automatically on sign-up (password or OAuth). Users can edit their name, phone, avatar and preferences. Only admins can change `role` or `is_suspended`.
- **programs / program_modules**: program content. A client can read it only while all of these are true:
  - they have an **active prescription** inside its start and end dates;
  - the program is **published**;
  - they are **not suspended**;
  - if `requires_subscription` is set, they have an **active or trialing subscription**.
- **prescriptions**: coaches and admins assign programs to clients.
- **subscriptions**: written only by server code holding the secret key, such as a payment webhook. Clients can read their own.
- **module_progress**: saved progress per module. A client can write it only for modules they are authorized to see.
- **inquiries**: inserted only by the Worker, after Turnstile and rate limiting. Users see their own; staff work the queue.
- **my_programs** (view): the signed-in user's prescribed programs.
- **exercises**: the exercise library (category, level, muscles, equipment, cues, demo video). Any signed-in user can read published exercises; coaches and admins manage them.
- **module_exercises**: the workout inside a program module (exercise, sets, reps, load, rest, tempo). Readable only by people who can read that module.
- **module_workouts** (view): a module's workout in order, with exercise details.
- **billing_plans**: what can be bought (Stripe price ID, monthly or one-time, display price). Anyone can read active plans; only admins change them.
- **billing_customers**: links an account to its Stripe customer. Written only by the Worker.
- **stripe_events**: webhook events already handled, so a replayed event does nothing. Nobody but the Worker can read it.

## Login protection (layered)
1. **Cloudflare edge**: the WAF rate-limiting rule, Bot Fight Mode and custom rules.
2. **Worker**: the Rate Limiting binding allows 10 attempts per minute per IP for each auth action. Bodies are size-capped and validated, unknown origins are refused, and error messages are generic.
3. **Account lockout**: 5 failures in 15 minutes lock that email for 15 minutes. Each repeat lockout doubles the time (30 min, 1 h … up to 24 h).
4. **IP lockout**: 30 failures from one IP in 15 minutes, across any accounts (password spraying), block that IP for 1 hour.
5. **Turnstile CAPTCHA**, enforced by Supabase Auth itself, so going around the Worker doesn't help.
6. **Access token hook**: no token is issued for a password login while the account is locked, or for a suspended account. A suspended user is signed out at their next token refresh, within 1 hour. OAuth sign-in still works during a password lockout, so the real owner isn't locked out.
7. **Supabase settings**: email must be confirmed, passwords need at least 10 characters with mixed case and digits, refresh tokens rotate, and access tokens last 1 hour.

All the limits can be changed in `private.auth_guard_settings`. Admins can unlock an account from the SQL Editor with `select admin_unlock_account('user@example.com')`.

## Setup
1. **Create a Supabase project** (Free plan).
2. **Apply the migrations.** Either:
   ```bash
   npx supabase link --project-ref <ref>
   ```
   ```bash
   npx supabase db push
   ```
   or paste both files, in order, into the SQL Editor.
3. **Push the auth config**, or set the same values in the dashboard:
   ```bash
   npx supabase config push
   ```
   Then confirm these in the dashboard:
   - Authentication → Hooks → **Custom Access Token** → `public.custom_access_token_hook`
   - Authentication → Attack Protection → **CAPTCHA**: Turnstile
   - Authentication → Rate Limits → **IP Address Forwarding**: ON. This lets Supabase see each user's real IP behind the Worker.
   - Authentication → Providers → **Google** (and Apple or GitHub). At each provider, register the callback URL `https://<ref>.supabase.co/auth/v1/callback`.
   - Authentication → URL Configuration → your site URL and redirect URLs.
4. **Cloudflare**: follow `cloudflare/SECURITY-SETUP.md`.
5. **Make yourself admin** in the SQL Editor:
   ```sql
   update profiles set role = 'admin' where email = 'you@yourdomain.com';
   ```
6. **Stripe** (start in test mode):
   1. Products → add a product and a price for each plan. Copy each price ID (`price_...`).
   2. Add each plan in the SQL Editor:
      ```sql
      insert into billing_plans (code, name, stripe_price_id, mode, amount_cents, interval_label)
      values ('monthly', 'Monthly coaching', 'price_...', 'subscription', 2900, 'month');
      -- one-time purchase that unlocks 90 days:
      insert into billing_plans (code, name, stripe_price_id, mode, access_days, amount_cents, interval_label)
      values ('summer-pack', 'Summer program', 'price_...', 'payment', 90, 9900, 'one-time');
      ```
      Then set `requires_subscription = true` on the programs that need a purchase.
   3. Developers → Webhooks → Add endpoint `https://<worker>/v1/stripe/webhook` with events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`. Copy its signing secret.
   4. Settings → Billing → Customer portal: turn it on (lets people update cards and cancel).
   5. Put the keys in the Worker (see `cloudflare/SECURITY-SETUP.md` §8) and set `SITE_URL` in `worker/wrangler.toml`.
   6. The site needs a `/pricing` page with buttons that call `POST /v1/billing/checkout` with `{ "plan": "monthly" }` and the user's access token, then go to the returned `url`; and an `/account` page with a "Manage billing" button that calls `/v1/billing/portal`. See `examples/client.ts`.
7. **Optional daily cleanup** (Database → Extensions → enable `pg_cron`):
   ```sql
   select cron.schedule('purge-auth-guard', '17 3 * * *', 'select private.purge_auth_guard_data()');
   ```

## Running the tests
```bash
# Worker (34 tests)
cd worker && npm install && npm test && npm run typecheck
```
```bash
# Database security rules (21 test groups) against any throwaway Postgres 15+
psql "$DB" -f supabase/tests/00_local_supabase_stub.sql \
  -f supabase/migrations/20261214000100_core_schema.sql \
  -f supabase/migrations/20261214000200_auth_guard.sql \
  -f supabase/migrations/20261214000300_exercises_and_billing.sql \
  -f supabase/tests/10_security_tests.sql \
  -f supabase/tests/20_exercises_billing_tests.sql
```

## Free-plan limits to know about
- **Supabase Free**:
  - Projects **pause after 1 week of inactivity**.
  - 500 MB database and 50k monthly active users.
  - The password-verification hook, session time limits, inactivity timeouts and one-session-per-user are paid features. That's why this design does lockouts in the Worker plus the free access-token hook.
  - Leaked-password (HaveIBeenPwned) checks are a paid feature too.
- **Cloudflare Free**:
  - Workers: 100k requests/day and 10 ms CPU per request. The gateway uses well under that.
  - 5 WAF custom rules and 1 rate-limiting rule.
- **Stripe**: no monthly fee; Stripe charges per successful payment (see stripe.com/pricing).

## Website
`site/` is plain HTML/CSS/JS with no build step. Before going live:
1. Set `gatewayUrl` in `site/assets/js/config.js` to the deployed Worker URL.
2. Replace the Turnstile test site key `1x00000000000000000000AA` in `contact.html` and `login.html` with your real site key.
3. Host it free on Cloudflare Pages: Workers & Pages → Create → Pages → upload the `site` folder.
4. Add the site's address to `ALLOWED_ORIGINS` in `worker/wrangler.toml`, and to Supabase Auth → URL Configuration (site URL and the redirect `https://<your-site>/login.html`).
