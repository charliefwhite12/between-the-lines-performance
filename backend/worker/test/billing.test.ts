import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import { verifyStripeSignature } from "../src/billing";
import { PLATFORM_RULES } from "../src/platform";

const ORIGIN = "https://app.example.com";
const USER = "0b8a3c1e-1d2f-4a5b-9c6d-7e8f9a0b1c2d";
const WHSEC = "whsec_test";

function limiter(allow = true): RateLimit {
  return { limit: vi.fn(async () => ({ success: allow })) } as unknown as RateLimit;
}
function makeEnv(over: Partial<Env> = {}): Env {
  return {
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_SECRET_KEY: "sb_secret_test",
    TURNSTILE_SECRET_KEY: "ts_secret",
    IP_HASH_SALT: "salt",
    ALLOWED_ORIGINS: ORIGIN,
    AUTH_LIMITER: limiter(),
    INQUIRY_LIMITER: limiter(),
    BILLING_LIMITER: limiter(),
    STRIPE_SECRET_KEY: "sk_test_x",
    STRIPE_WEBHOOK_SECRET: WHSEC,
    SITE_URL: "https://site.example.com",
    ...over,
  };
}

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
let calls: { url: string; init: RequestInit }[] = [];
function mockFetch(handler: Handler) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return handler(url, init);
  }));
}
const j = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const form = (c: { init: RequestInit }) => new URLSearchParams(String(c.init.body));

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.unstubAllGlobals());

function authedPost(path: string, body: unknown, token = "good"): Request {
  return new Request(`https://gw.example.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.9", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

const plan = { code: "monthly", stripe_price_id: "price_123", mode: "subscription", access_days: null };

describe("checkout", () => {
  it("requires a signed-in user", async () => {
    mockFetch((url) => (url.endsWith("/auth/v1/user") ? j(401, {}) : j(500, {})));
    const res = await worker.fetch(authedPost("/v1/billing/checkout", { plan: "monthly" }, "bad"), makeEnv());
    expect(res.status).toBe(401);
    expect(calls.some((c) => c.url.includes("stripe.com"))).toBe(false);
  });

  it("refuses plans that aren't listed as active", async () => {
    mockFetch((url) => {
      if (url.endsWith("/auth/v1/user")) return j(200, { id: USER, email: "a@example.com" });
      if (url.includes("/rest/v1/billing_plans")) return j(200, []);
      return j(500, {});
    });
    const res = await worker.fetch(authedPost("/v1/billing/checkout", { plan: "free-stuff" }), makeEnv());
    expect(res.status).toBe(400);
    expect(calls.some((c) => c.url.includes("stripe.com"))).toBe(false);
  });

  it("rejects malformed plan codes before any lookup", async () => {
    mockFetch((url) => (url.endsWith("/auth/v1/user") ? j(200, { id: USER, email: null }) : j(500, {})));
    const res = await worker.fetch(authedPost("/v1/billing/checkout", { plan: "monthly&is_active=is.false" }), makeEnv());
    expect(res.status).toBe(400);
    expect(calls.some((c) => c.url.includes("billing_plans"))).toBe(false);
  });

  it("creates a customer once, then a checkout session with server-chosen price and links", async () => {
    let linked = false;
    mockFetch((url, init) => {
      if (url.endsWith("/auth/v1/user")) return j(200, { id: USER, email: "a@example.com" });
      if (url.includes("/rest/v1/billing_plans")) return j(200, [plan]);
      if (url.includes("/rest/v1/billing_customers") && init.method === "GET")
        return j(200, linked ? [{ stripe_customer_id: "cus_1" }] : []);
      if (url.includes("/rest/v1/billing_customers") && init.method === "POST") { linked = true; return new Response(null, { status: 201 }); }
      if (url.endsWith("/v1/customers")) return j(200, { id: "cus_1" });
      if (url.endsWith("/v1/checkout/sessions")) return j(200, { url: "https://checkout.stripe.com/c/pay/cs_1" });
      return j(500, {});
    });
    const res = await worker.fetch(authedPost("/v1/billing/checkout", { plan: "monthly", price: "price_hacker" }), makeEnv());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_1" });

    const cust = calls.find((c) => c.url.endsWith("/v1/customers"))!;
    expect((cust.init.headers as Record<string, string>)["Idempotency-Key"]).toBe(`customer-${USER}`);
    const sess = form(calls.find((c) => c.url.endsWith("/v1/checkout/sessions"))!);
    expect(sess.get("line_items[0][price]")).toBe("price_123");
    expect(sess.get("customer")).toBe("cus_1");
    expect(sess.get("client_reference_id")).toBe(USER);
    expect(sess.get("mode")).toBe("subscription");
    expect(sess.get("subscription_data[metadata][user_id]")).toBe(USER);
    expect(sess.get("success_url")).toBe("https://site.example.com/account?checkout=success");
    expect(sess.get("cancel_url")).toBe("https://site.example.com/pricing?checkout=cancelled");
    // the secret key never leaves the Worker except to Stripe
    for (const c of calls.filter((c) => !c.url.includes("stripe.com"))) {
      expect(JSON.stringify(c.init.headers ?? {})).not.toContain("sk_test_x");
    }
  });

  it("is rate limited", async () => {
    mockFetch(() => j(500, {}));
    const res = await worker.fetch(authedPost("/v1/billing/checkout", { plan: "monthly" }), makeEnv({ BILLING_LIMITER: limiter(false) }));
    expect(res.status).toBe(429);
  });
});

describe("portal", () => {
  it("404s for users who never bought anything", async () => {
    mockFetch((url) => {
      if (url.endsWith("/auth/v1/user")) return j(200, { id: USER, email: null });
      if (url.includes("/rest/v1/billing_customers")) return j(200, []);
      return j(500, {});
    });
    const res = await worker.fetch(authedPost("/v1/billing/portal", {}), makeEnv());
    expect(res.status).toBe(404);
  });
  it("opens the portal for the caller's own customer", async () => {
    mockFetch((url) => {
      if (url.endsWith("/auth/v1/user")) return j(200, { id: USER, email: null });
      if (url.includes("/rest/v1/billing_customers")) return j(200, [{ stripe_customer_id: "cus_1" }]);
      if (url.endsWith("/v1/billing_portal/sessions")) return j(200, { url: "https://billing.stripe.com/p/session/x" });
      return j(500, {});
    });
    const res = await worker.fetch(authedPost("/v1/billing/portal", {}), makeEnv());
    expect(res.status).toBe(200);
    const p = form(calls.find((c) => c.url.endsWith("/v1/billing_portal/sessions"))!);
    expect(p.get("customer")).toBe("cus_1");
    expect(p.get("return_url")).toBe("https://site.example.com/account");
  });
});

// ---------------------------------------------------------------------------
async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function signed(event: unknown, { secret = WHSEC, t = Math.floor(Date.now() / 1000) } = {}): Promise<Request> {
  const body = JSON.stringify(event);
  const sig = await hmac(secret, `${t}.${body}`);
  return new Request("https://gw.example.com/v1/stripe/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Stripe-Signature": `t=${t},v1=${sig}` },
    body,
  });
}

describe("stripe signature", () => {
  it("accepts a valid signature and rejects tampering, wrong secret and stale timestamps", async () => {
    const now = 1_800_000_000;
    const sig = await hmac(WHSEC, `${now}.{"a":1}`);
    expect(await verifyStripeSignature(`t=${now},v1=${sig}`, '{"a":1}', WHSEC, now)).toBe(true);
    expect(await verifyStripeSignature(`t=${now},v1=${sig}`, '{"a":2}', WHSEC, now)).toBe(false);
    expect(await verifyStripeSignature(`t=${now},v1=${sig}`, '{"a":1}', "whsec_other", now)).toBe(false);
    expect(await verifyStripeSignature(`t=${now},v1=${sig}`, '{"a":1}', WHSEC, now + 301)).toBe(false);
    expect(await verifyStripeSignature(null, '{"a":1}', WHSEC, now)).toBe(false);
    expect(await verifyStripeSignature(`t=${now}`, '{"a":1}', WHSEC, now)).toBe(false);
  });
});

describe("webhook", () => {
  const subEvent = { id: "evt_1", type: "customer.subscription.updated", data: { object: { id: "sub_1" } } };
  const stripeSub = {
    id: "sub_1",
    status: "active",
    customer: "cus_1",
    cancel_at_period_end: false,
    metadata: { user_id: USER },
    items: { data: [{ current_period_end: 1_900_000_000, price: { id: "price_123" } }] },
  };

  it("rejects unsigned requests without touching the database", async () => {
    mockFetch(() => j(500, {}));
    const res = await worker.fetch(new Request("https://gw.example.com/v1/stripe/webhook", { method: "POST", body: JSON.stringify(subEvent) }), makeEnv());
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("rejects a forged signature", async () => {
    mockFetch(() => j(500, {}));
    const res = await worker.fetch(await signed(subEvent, { secret: "whsec_attacker" }), makeEnv());
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("re-reads the subscription from Stripe and upserts it", async () => {
    mockFetch((url, init) => {
      if (url.includes("/rest/v1/stripe_events") && init.method === "GET") return j(200, []);
      if (url.endsWith("/v1/subscriptions/sub_1")) return j(200, stripeSub);
      if (url.includes("/rest/v1/billing_plans")) return j(200, [plan]);
      return new Response(null, { status: 201 });
    });
    const res = await worker.fetch(await signed(subEvent), makeEnv());
    expect(res.status).toBe(200);
    const up = calls.find((c) => c.url.includes("/rest/v1/subscriptions"))!;
    expect(up.url).toContain("on_conflict=provider_subscription_id");
    const row = JSON.parse(String(up.init.body));
    expect(row).toMatchObject({ user_id: USER, plan: "monthly", status: "active", provider_subscription_id: "sub_1", provider: "stripe" });
    expect(row.current_period_end).toBe(new Date(1_900_000_000 * 1000).toISOString());
    expect(calls.some((c) => c.url.includes("/rest/v1/stripe_events") && c.init.method === "POST")).toBe(true);
  });

  it("maps Stripe statuses that should not grant access", async () => {
    mockFetch((url, init) => {
      if (url.includes("/rest/v1/stripe_events") && init.method === "GET") return j(200, []);
      if (url.endsWith("/v1/subscriptions/sub_1")) return j(200, { ...stripeSub, status: "unpaid" });
      if (url.includes("/rest/v1/billing_plans")) return j(200, [plan]);
      return new Response(null, { status: 201 });
    });
    await worker.fetch(await signed(subEvent), makeEnv());
    const row = JSON.parse(String(calls.find((c) => c.url.includes("/rest/v1/subscriptions"))!.init.body));
    expect(row.status).toBe("past_due");
  });

  it("ignores replayed events", async () => {
    mockFetch((url) => (url.includes("/rest/v1/stripe_events") ? j(200, [{ id: "evt_1" }]) : j(500, {})));
    const res = await worker.fetch(await signed(subEvent), makeEnv());
    expect(res.status).toBe(200);
    expect(calls.some((c) => c.url.includes("stripe.com"))).toBe(false);
  });

  it("returns 500 (so Stripe retries) and does not mark the event done when the database fails", async () => {
    mockFetch((url, init) => {
      if (url.includes("/rest/v1/stripe_events") && init.method === "GET") return j(200, []);
      if (url.endsWith("/v1/subscriptions/sub_1")) return j(200, stripeSub);
      if (url.includes("/rest/v1/billing_plans")) return j(200, [plan]);
      if (url.includes("/rest/v1/subscriptions")) return j(503, {});
      return new Response(null, { status: 201 });
    });
    const res = await worker.fetch(await signed(subEvent), makeEnv());
    expect(res.status).toBe(500);
    expect(calls.some((c) => c.url.includes("/rest/v1/stripe_events") && c.init.method === "POST")).toBe(false);
  });

  it("grants time-limited access for a paid one-time checkout", async () => {
    const ev = {
      id: "evt_2",
      type: "checkout.session.completed",
      data: { object: { id: "cs_1", mode: "payment", payment_status: "paid", customer: "cus_1", subscription: null, client_reference_id: USER, metadata: { plan_code: "summer-pack" } } },
    };
    mockFetch((url, init) => {
      if (url.includes("/rest/v1/stripe_events") && init.method === "GET") return j(200, []);
      if (url.includes("/rest/v1/billing_plans")) return j(200, [{ code: "summer-pack", stripe_price_id: "price_9", mode: "payment", access_days: 90 }]);
      return new Response(null, { status: 201 });
    });
    const before = Date.now();
    const res = await worker.fetch(await signed(ev), makeEnv());
    expect(res.status).toBe(200);
    const row = JSON.parse(String(calls.find((c) => c.url.includes("/rest/v1/subscriptions"))!.init.body));
    expect(row).toMatchObject({ user_id: USER, plan: "summer-pack", status: "active", provider_subscription_id: "cs_1" });
    const end = Date.parse(row.current_period_end);
    expect(end - before).toBeGreaterThanOrEqual(90 * 86_400_000 - 1000);
  });

  it("does not grant access for an unpaid one-time checkout", async () => {
    const ev = {
      id: "evt_3",
      type: "checkout.session.completed",
      data: { object: { id: "cs_2", mode: "payment", payment_status: "unpaid", customer: "cus_1", subscription: null, client_reference_id: USER, metadata: { plan_code: "summer-pack" } } },
    };
    mockFetch((url, init) => {
      if (url.includes("/rest/v1/stripe_events") && init.method === "GET") return j(200, []);
      return new Response(null, { status: 201 });
    });
    await worker.fetch(await signed(ev), makeEnv());
    expect(calls.some((c) => c.url.includes("/rest/v1/subscriptions"))).toBe(false);
  });
});

describe("platform config", () => {
  it("is public, cacheable and maps every app screen to a web path", async () => {
    const res = await worker.fetch(new Request("https://gw.example.com/v1/config", { headers: { Origin: ORIGIN } }), makeEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=300");
    const body = (await res.json()) as typeof PLATFORM_RULES;
    expect(body.routes.every((r) => r.web.startsWith("/"))).toBe(true);
    expect(new Set(body.routes.map((r) => r.screen)).size).toBe(body.routes.length);
  });
});
