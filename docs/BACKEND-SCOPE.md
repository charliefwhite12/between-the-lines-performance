# Back-end scope (14 Dec 2026)

What the site needs, what exists, and what is left. "Built" means the code is in
this branch with passing tests. "Live" means it is switched on for real visitors.

| Piece | Status | Where |
|---|---|---|
| User accounts (non-sensitive info: name, email, phone, preferences) | Built. Database tables are already in the Supabase project. Not connected to the site yet. | `backend/supabase/migrations/…_core_schema.sql` |
| Authorization rules (client / coach / admin, who sees which program, suspension) | Built and tested. In the Supabase project. | same, plus `…_auth_guard.sql` |
| Login protection (lockouts, CAPTCHA, rate limits) | Built and tested. Gateway not deployed yet. | `backend/worker`, `…_auth_guard.sql` |
| Exercise database (library + workouts inside programs) | **New.** Built and tested, with a 31-exercise starter list. Not yet in the Supabase project. | `…_exercises_and_billing.sql`, `supabase/seed/exercises.sql` |
| Stripe payments (checkout, billing portal, webhook → access) | **New.** Built and tested. Needs a Stripe account and keys. | `backend/worker/src/billing.ts` |
| Mobile ↔ web rules | **New.** Written rules plus a `/v1/config` endpoint any app or page can read. | `docs/MOBILE-WEB-RULES.md`, `backend/worker/src/platform.ts` |
| Cloudflare security layer | Settings guide written and updated for Stripe; gateway code ready. Needs Charlie's Cloudflare account to deploy. | `backend/cloudflare/SECURITY-SETUP.md` |
| Automatic tests on GitHub | **New.** Runs on every push to `backend/`. | `.github/workflows/backend-tests.yml` |

## Gaps that are not back end
- The live Next.js site's code is not in this repository (only on Vercel). It needs to be imported before pages like `/pricing`, `/account`, `/programs` and `/exercises` can be added and wired to the back end.
- Known navigation bugs on the live site: the "Our Approach" button links to `/approach`, which doesn't exist, and the About page still shows "Founder Name" placeholders.

## Steps only Charlie can do (accounts and keys)
1. **Stripe**: create an account, add products and prices, create a restricted key and the webhook endpoint (`backend/README.md` step 6).
2. **Cloudflare**: sign in, create a Turnstile widget, and deploy the gateway (`backend/cloudflare/SECURITY-SETUP.md`).
3. **Supabase**: apply the new migration (or let Claude do it), turn on the access-token hook and CAPTCHA.
4. Put the keys in place as Worker secrets. Never paste keys into chat, code or GitHub.
