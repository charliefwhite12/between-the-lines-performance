/**
 * Stripe payments.
 *
 *   POST /v1/billing/checkout  { plan: "<billing_plans.code>" }  (Authorization: Bearer <supabase token>)
 *        -> { url } : send the browser there. Stripe hosts the card form, so card
 *           data never touches our site, Worker or database.
 *   POST /v1/billing/portal    (Authorization: Bearer <supabase token>)
 *        -> { url } : Stripe's customer portal (update card, cancel, invoices).
 *   POST /v1/stripe/webhook    called by Stripe only. The signature is verified
 *        with STRIPE_WEBHOOK_SECRET before anything is read from the body.
 *
 * Rules
 *   - The browser names a plan code, never a price or amount. Only plans that are
 *     active in public.billing_plans can be bought.
 *   - Success/cancel links are built from SITE_URL, never from the request.
 *   - Access is granted only by the webhook (server to server), never by the
 *     success page. The webhook re-reads each subscription from Stripe, so events
 *     that arrive late or out of order can't roll access back.
 *   - Each Stripe event ID is recorded, so replays are ignored.
 */
import {
  type Env,
  HttpError,
  UUID_RE,
  clientIp,
  json,
  rateLimit,
  readJson,
  str,
  userFromBearer,
} from "./lib";

const STRIPE_API = "https://api.stripe.com/v1";
const WEBHOOK_MAX_BYTES = 256 * 1024;
const SIGNATURE_TOLERANCE_SECONDS = 300;
const PLAN_CODE_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// ---------------------------------------------------------------------------
// Stripe REST (form-encoded; no SDK needed in a Worker)
// ---------------------------------------------------------------------------
type Params = Record<string, string | number | boolean | undefined | null>;

function formEncode(params: Params): string {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) out.append(k, String(v));
  }
  return out.toString();
}

async function stripe<T>(env: Env, method: "GET" | "POST", path: string, params: Params = {}, idempotencyKey?: string): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` };
  let url = `${STRIPE_API}${path}`;
  let body: string | undefined;
  if (method === "GET") {
    const q = formEncode(params);
    if (q) url += `?${q}`;
  } else {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = formEncode(params);
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  }
  const res = await fetch(url, { method, headers, body });
  const data = (await res.json().catch(() => ({}))) as T & { error?: { type?: string; code?: string } };
  if (!res.ok) {
    // Log the type/code only: Stripe error messages can echo request data.
    console.error("stripe error", res.status, path, data.error?.type, data.error?.code);
    throw new Error(`stripe ${res.status}`);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Supabase (service role) helpers
// ---------------------------------------------------------------------------
async function sb<T>(env: Env, method: string, path: string, body?: unknown, prefer?: string): Promise<T> {
  // Same auth as the rest of the gateway: the secret key in the apikey header.
  const headers: Record<string, string> = { apikey: env.SUPABASE_SECRET_KEY, "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    console.error("supabase error", res.status, method, path.split("?")[0]);
    throw new Error(`supabase ${res.status}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

interface Plan {
  code: string;
  stripe_price_id: string;
  mode: "subscription" | "payment";
  access_days: number | null;
}

async function activePlan(env: Env, code: string): Promise<Plan | null> {
  const rows = await sb<Plan[]>(
    env,
    "GET",
    `billing_plans?code=eq.${encodeURIComponent(code)}&is_active=is.true&select=code,stripe_price_id,mode,access_days&limit=1`,
  );
  return rows[0] ?? null;
}

async function planByPrice(env: Env, priceId: string): Promise<Plan | null> {
  const rows = await sb<Plan[]>(
    env,
    "GET",
    `billing_plans?stripe_price_id=eq.${encodeURIComponent(priceId)}&select=code,stripe_price_id,mode,access_days&limit=1`,
  );
  return rows[0] ?? null;
}

async function customerIdForUser(env: Env, userId: string): Promise<string | null> {
  const rows = await sb<{ stripe_customer_id: string }[]>(
    env,
    "GET",
    `billing_customers?user_id=eq.${userId}&select=stripe_customer_id&limit=1`,
  );
  return rows[0]?.stripe_customer_id ?? null;
}

async function userIdForCustomer(env: Env, customerId: string): Promise<string | null> {
  const rows = await sb<{ user_id: string }[]>(
    env,
    "GET",
    `billing_customers?stripe_customer_id=eq.${encodeURIComponent(customerId)}&select=user_id&limit=1`,
  );
  return rows[0]?.user_id ?? null;
}

async function linkCustomer(env: Env, userId: string, customerId: string): Promise<void> {
  await sb(env, "POST", "billing_customers?on_conflict=user_id", { user_id: userId, stripe_customer_id: customerId }, "resolution=ignore-duplicates,return=minimal");
}

// ---------------------------------------------------------------------------
// Checkout + portal
// ---------------------------------------------------------------------------
async function requireUser(req: Request, env: Env, ip: string) {
  const user = await userFromBearer(req, env, ip);
  if (!user) throw new HttpError(401, "Please sign in first.");
  return user;
}

function siteUrl(env: Env, path: string): string {
  return new URL(path, env.SITE_URL).toString();
}

export async function handleCheckout(req: Request, env: Env): Promise<Response> {
  const ip = clientIp(req);
  await rateLimit(env.BILLING_LIMITER, `checkout:${ip}`);
  const user = await requireUser(req, env, ip);
  const body = await readJson(req);
  const code = str(body, "plan", { min: 1, max: 40 });
  if (!PLAN_CODE_RE.test(code)) throw new HttpError(400, "Unknown plan");

  const plan = await activePlan(env, code);
  if (!plan) throw new HttpError(400, "Unknown plan");

  // One Stripe customer per account, created on first checkout.
  let customer = await customerIdForUser(env, user.id);
  if (!customer) {
    const created = await stripe<{ id: string }>(
      env,
      "POST",
      "/customers",
      { email: user.email ?? undefined, "metadata[user_id]": user.id },
      `customer-${user.id}`,
    );
    customer = created.id;
    await linkCustomer(env, user.id, customer);
    // If two tabs raced, keep whichever link was stored first.
    customer = (await customerIdForUser(env, user.id)) ?? customer;
  }

  const session = await stripe<{ url: string }>(env, "POST", "/checkout/sessions", {
    mode: plan.mode,
    customer,
    client_reference_id: user.id,
    "line_items[0][price]": plan.stripe_price_id,
    "line_items[0][quantity]": 1,
    success_url: siteUrl(env, "/account?checkout=success"),
    cancel_url: siteUrl(env, "/pricing?checkout=cancelled"),
    allow_promotion_codes: true,
    "metadata[user_id]": user.id,
    "metadata[plan_code]": plan.code,
    ...(plan.mode === "subscription"
      ? { "subscription_data[metadata][user_id]": user.id, "subscription_data[metadata][plan_code]": plan.code }
      : { "payment_intent_data[metadata][user_id]": user.id }),
  });
  return json(req, env, 200, { url: session.url });
}

export async function handlePortal(req: Request, env: Env): Promise<Response> {
  const ip = clientIp(req);
  await rateLimit(env.BILLING_LIMITER, `portal:${ip}`);
  const user = await requireUser(req, env, ip);
  const customer = await customerIdForUser(env, user.id);
  if (!customer) return json(req, env, 404, { error: "no_billing_account", message: "No purchases on this account yet." });
  const session = await stripe<{ url: string }>(env, "POST", "/billing_portal/sessions", {
    customer,
    return_url: siteUrl(env, "/account"),
  });
  return json(req, env, 200, { url: session.url });
}

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Stripe's scheme: header "t=<unix>,v1=<hex>[,v1=...]", signed payload "<t>.<raw body>". */
export async function verifyStripeSignature(header: string | null, rawBody: string, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!header || !secret) return false;
  let t = "";
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2);
    if (k === "t") t = v ?? "";
    else if (k === "v1" && v) v1.push(v);
  }
  const ts = Number(t);
  if (!t || !Number.isInteger(ts) || v1.length === 0) return false;
  if (Math.abs(nowSeconds - ts) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = await hmacHex(secret, `${t}.${rawBody}`);
  return v1.some((sig) => timingSafeEqual(sig, expected));
}

const STATUS_MAP: Record<string, string> = {
  trialing: "trialing",
  active: "active",
  past_due: "past_due",
  unpaid: "past_due",
  paused: "past_due",
  canceled: "canceled",
  incomplete: "incomplete",
  incomplete_expired: "expired",
};

interface StripeSubscription {
  id: string;
  status: string;
  customer: string;
  cancel_at_period_end?: boolean;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items?: { data?: { current_period_end?: number; price?: { id?: string } }[] };
}

async function syncSubscription(env: Env, subscriptionId: string, userIdHint: string | null): Promise<void> {
  const sub = await stripe<StripeSubscription>(env, "GET", `/subscriptions/${encodeURIComponent(subscriptionId)}`);
  let userId = sub.metadata?.user_id ?? userIdHint ?? (await userIdForCustomer(env, sub.customer));
  if (!userId || !UUID_RE.test(userId)) {
    console.error("subscription without a known user", sub.id);
    return;
  }
  await linkCustomer(env, userId, sub.customer);

  const item = sub.items?.data?.[0];
  const priceId = item?.price?.id ?? "";
  const plan = priceId ? await planByPrice(env, priceId) : null;
  // Newer Stripe API versions report the period end on the subscription item.
  const periodEnd = sub.current_period_end ?? item?.current_period_end;

  await sb(env, "POST", "subscriptions?on_conflict=provider_subscription_id", {
    user_id: userId,
    plan: (plan?.code ?? sub.metadata?.plan_code ?? priceId ?? "unknown").slice(0, 80),
    status: STATUS_MAP[sub.status] ?? "expired",
    provider: "stripe",
    provider_customer_id: sub.customer,
    provider_subscription_id: sub.id,
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    cancel_at_period_end: Boolean(sub.cancel_at_period_end),
  }, "resolution=merge-duplicates,return=minimal");
}

interface CheckoutSession {
  id: string;
  mode: string;
  payment_status: string;
  customer: string | null;
  subscription: string | null;
  client_reference_id: string | null;
  metadata?: Record<string, string>;
}

/** One-time purchases: grant access_days of access, recorded like a subscription. */
async function grantOneTime(env: Env, session: CheckoutSession, userId: string): Promise<void> {
  const code = session.metadata?.plan_code ?? "";
  const plan = PLAN_CODE_RE.test(code) ? await activePlanAnyState(env, code) : null;
  if (!plan || plan.mode !== "payment" || !plan.access_days) {
    console.error("paid session for unknown one-time plan", session.id);
    return;
  }
  // Insert once per checkout session; a replay or retry changes nothing.
  await sb(env, "POST", "subscriptions?on_conflict=provider_subscription_id", {
    user_id: userId,
    plan: plan.code,
    status: "active",
    provider: "stripe",
    provider_customer_id: session.customer,
    provider_subscription_id: session.id,
    current_period_end: new Date(Date.now() + plan.access_days * 86_400_000).toISOString(),
    cancel_at_period_end: true,
  }, "resolution=ignore-duplicates,return=minimal");
}

async function activePlanAnyState(env: Env, code: string): Promise<Plan | null> {
  const rows = await sb<Plan[]>(env, "GET", `billing_plans?code=eq.${encodeURIComponent(code)}&select=code,stripe_price_id,mode,access_days&limit=1`);
  return rows[0] ?? null;
}

async function handleCheckoutCompleted(env: Env, session: CheckoutSession): Promise<void> {
  const userId = session.client_reference_id ?? session.metadata?.user_id ?? null;
  if (!userId || !UUID_RE.test(userId)) {
    console.error("checkout session without a user", session.id);
    return;
  }
  if (session.customer) await linkCustomer(env, userId, session.customer);
  if (session.mode === "subscription" && session.subscription) {
    await syncSubscription(env, session.subscription, userId);
  } else if (session.mode === "payment" && session.payment_status === "paid") {
    await grantOneTime(env, session, userId);
  }
}

export async function handleStripeWebhook(req: Request, env: Env): Promise<Response> {
  const declared = Number(req.headers.get("Content-Length") ?? "0");
  if (declared > WEBHOOK_MAX_BYTES) throw new HttpError(413, "Request too large");
  const raw = await req.text();
  if (raw.length > WEBHOOK_MAX_BYTES) throw new HttpError(413, "Request too large");

  if (!(await verifyStripeSignature(req.headers.get("Stripe-Signature"), raw, env.STRIPE_WEBHOOK_SECRET))) {
    return json(req, env, 400, { error: "bad_signature" });
  }

  const event = JSON.parse(raw) as { id: string; type: string; data: { object: Record<string, unknown> } };
  if (typeof event.id !== "string" || !/^evt_[A-Za-z0-9]+$/.test(event.id)) {
    return json(req, env, 400, { error: "bad_event" });
  }

  const seen = await sb<{ id: string }[]>(env, "GET", `stripe_events?id=eq.${event.id}&select=id&limit=1`);
  if (seen.length > 0) return json(req, env, 200, { received: true, duplicate: true });

  const obj = event.data?.object ?? {};
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      await handleCheckoutCompleted(env, obj as unknown as CheckoutSession);
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      await syncSubscription(env, String(obj.id), null);
      break;
    default:
      // Not needed for access control; acknowledged so Stripe stops retrying.
      break;
  }

  // Recorded after processing: if processing throws, Stripe retries the event.
  await sb(env, "POST", "stripe_events?on_conflict=id", { id: event.id, type: String(event.type).slice(0, 100) }, "resolution=ignore-duplicates,return=minimal");
  return json(req, env, 200, { received: true });
}
