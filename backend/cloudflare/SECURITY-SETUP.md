# Cloudflare hardening (Free plan, no subscription)

Everything below is on Cloudflare's **Free** plan. The Worker code in `../worker`
handles the application-level protections; this page covers the dashboard settings
around it.

> Free-plan allowances change from time to time. If a setting below is missing
> from your dashboard, check the current plan comparison on cloudflare.com.

## 1. Turnstile (free CAPTCHA replacement)
1. Dashboard → **Turnstile** → *Add widget*. Add your site's hostnames. Mode: **Managed**.
2. Keep the **Site key** for your front end and the **Secret key** for two places:
   - Supabase → Authentication → Attack Protection → **Enable CAPTCHA** → Turnstile → paste the secret.
   - Worker: `npx wrangler secret put TURNSTILE_SECRET_KEY` (used for the inquiry form).
3. Render the widget on the login, sign-up, password reset and contact forms, and send its token as `captchaToken`.

## 2. Deploy the Worker
```bash
cd worker && npm install
npx wrangler login
npx wrangler secret put SUPABASE_SECRET_KEY    # sb_secret_... from Supabase → Settings → API Keys
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler secret put IP_HASH_SALT           # e.g. output of: openssl rand -hex 32
# edit wrangler.toml: SUPABASE_URL, ALLOWED_ORIGINS, optional custom-domain route
npx wrangler deploy
```
The Workers Free plan allows 100,000 requests/day. The `ratelimits` bindings in `wrangler.toml` are included.

## 3. Domain & TLS (if your domain is on Cloudflare)
- DNS: the records for your site and `api.` should be **Proxied** (orange cloud).
- SSL/TLS → mode **Full (strict)**; Edge Certificates → **Always Use HTTPS** on,
  **Minimum TLS 1.2**, **HSTS** on (after confirming HTTPS works everywhere).
- Uncomment the `routes` custom-domain line in `wrangler.toml` so the gateway runs at `api.yourdomain.com`.

## 4. Security settings (Security → Settings / Bots)
- **Bot Fight Mode**: On. This challenges known automated traffic and bots.
- **Browser Integrity Check**: On.
- **Security Level**: Medium. Raise it to "I'm Under Attack" only during an active attack.

## 5. WAF custom rules (Free plan includes 5)
Security → WAF → Custom rules. Suggested set:

| # | Name | Expression | Action |
|---|------|-----------|--------|
| 1 | Auth: POST only | `(starts_with(http.request.uri.path, "/v1/auth/") and http.request.method ne "POST" and http.request.method ne "OPTIONS")` | Block |
| 2 | Block unknown paths | `(http.host eq "api.yourdomain.com" and not starts_with(http.request.uri.path, "/v1/"))` | Block |
| 3 | Empty user agent | `(http.user_agent eq "")` | Block |
| 4 | Challenge high-risk on auth | `(starts_with(http.request.uri.path, "/v1/auth/") and cf.threat_score gt 10)` | Managed Challenge |
| 5 | (optional) Geo-restrict | `(starts_with(http.request.uri.path, "/v1/auth/") and not ip.src.country in {"US" "CA"})` | Managed Challenge |

The `cf.threat_score` field may not be offered in every account. Skip rule 4 if it isn't there.

## 6. Rate limiting rule (Free plan includes 1)
Security → WAF → Rate limiting rules:
- **If** `starts_with(http.request.uri.path, "/v1/auth/")`
- **Characteristics**: IP
- **Period**: 10 seconds, **Requests**: 5
- **Action**: Block for 10 seconds

This sits in front of the Worker's own limits (10/min per IP for each auth action) and the database lockouts. It stops a flood before it spends Worker requests.

## 7. Managed rules
Security → WAF → Managed rules: make sure the **Cloudflare Free Managed Ruleset** is enabled.

## What Cloudflare does *not* front
Supabase's own endpoints (`<ref>.supabase.co`) can't be proxied through your Cloudflare
zone without Supabase's paid custom-domain add-on. They are still protected:
- The Data API is locked down by **Row Level Security**. The `anon` role has no table access at all, and `private` is not exposed.
- Direct calls to Supabase Auth must pass **Turnstile CAPTCHA** and Supabase's per-IP rate limits.
- Supabase's **access token hook** refuses password logins for accounts the gateway has locked, and refuses all logins and refreshes for suspended accounts.

## 8. Stripe payments
- The gateway's billing routes are `/v1/billing/checkout`, `/v1/billing/portal` (signed-in users, 10 per minute per IP) and `/v1/stripe/webhook` (Stripe only).
- The webhook is protected by Stripe's signature, checked with `STRIPE_WEBHOOK_SECRET` before anything in the body is used. Requests older than 5 minutes are refused, and each event is processed once.
- **Do not** put a challenge or Bot Fight Mode exception in front of `/v1/stripe/webhook` that could block Stripe. Bot Fight Mode can challenge Stripe's servers; if Stripe's dashboard shows webhook failures with status 403, add a WAF custom rule *Skip* for `http.request.uri.path eq "/v1/stripe/webhook"` (skip Bot Fight Mode / Super Bot Fight Mode only, not the managed ruleset).
- Rule 2 above (block unknown paths) already allows `/v1/...`, so no change is needed there.
- Secrets:
  ```bash
  npx wrangler secret put STRIPE_SECRET_KEY       # a restricted key is best, see below
  npx wrangler secret put STRIPE_WEBHOOK_SECRET   # whsec_... from the webhook endpoint
  ```
- **Restricted key** (Stripe → Developers → API keys → Create restricted key), so a leaked key can do little: Customers *Write*, Checkout Sessions *Write*, Customer portal *Write*, Subscriptions *Read*. Everything else *None*.
