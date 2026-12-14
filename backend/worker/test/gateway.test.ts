import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";

const ORIGIN = "https://app.example.com";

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
    STRIPE_WEBHOOK_SECRET: "whsec_test",
    SITE_URL: "https://site.example.com",
    ...over,
  };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`https://gw.example.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.9", ...headers },
    body: JSON.stringify(body),
  });
}

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
let calls: { url: string; init: RequestInit }[] = [];
function mockFetch(handler: Handler) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  }));
}
const j = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const allowed = { allowed: true, reason: null, retry_after_seconds: 0 };

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.unstubAllGlobals());

const login = { email: "Alice@Example.com", password: "hunter22", captchaToken: "tok" };

describe("origin & routing", () => {
  it("rejects unknown origins", async () => {
    const res = await worker.fetch(post("/v1/auth/login", login, { Origin: "https://evil.example" }), makeEnv());
    expect(res.status).toBe(403);
  });
  it("answers CORS preflight for allowed origin", async () => {
    const req = new Request("https://gw.example.com/v1/auth/login", { method: "OPTIONS", headers: { Origin: ORIGIN } });
    const res = await worker.fetch(req, makeEnv());
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
  });
  it("404s unknown routes and sets security headers", async () => {
    const res = await worker.fetch(post("/rest/v1/profiles", {}), makeEnv());
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("login", () => {
  it("succeeds, forwards captcha + client IP, records success", async () => {
    mockFetch((url) => {
      if (url.endsWith("/rpc/auth_guard_check")) return j(200, allowed);
      if (url.includes("/auth/v1/token")) return j(200, { access_token: "at", refresh_token: "rt", expires_in: 3600, user: { id: "u1" } });
      if (url.endsWith("/rpc/auth_guard_record")) return j(200, allowed);
      return j(500, {});
    });
    const res = await worker.fetch(post("/v1/auth/login", login), makeEnv());
    expect(res.status).toBe(200);
    expect((await res.json()).access_token).toBe("at");

    const auth = calls.find((c) => c.url.includes("/auth/v1/token"))!;
    const headers = auth.init.headers as Record<string, string>;
    expect(headers["Sb-Forwarded-For"]).toBe("203.0.113.9");
    const sent = JSON.parse(auth.init.body as string);
    expect(sent.email).toBe("alice@example.com");
    expect(sent.gotrue_meta_security.captcha_token).toBe("tok");

    const rec = JSON.parse(calls.find((c) => c.url.endsWith("auth_guard_record"))!.init.body as string);
    expect(rec.p_success).toBe(true);
    expect(rec.p_ip_hash).toMatch(/^[0-9a-f]{64}$/); // IP never sent in clear to the DB
  });

  it("blocks before contacting Supabase Auth when locked", async () => {
    mockFetch((url) => url.endsWith("auth_guard_check")
      ? j(200, { allowed: false, reason: "account_locked", retry_after_seconds: 840 })
      : j(500, {}));
    const res = await worker.fetch(post("/v1/auth/login", login), makeEnv());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("840");
    expect(calls.some((c) => c.url.includes("/auth/v1/token"))).toBe(false);
  });

  it("records failures and returns a generic 401", async () => {
    mockFetch((url) => {
      if (url.endsWith("auth_guard_check")) return j(200, allowed);
      if (url.includes("/auth/v1/token")) return j(400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
      return j(200, allowed);
    });
    const res = await worker.fetch(post("/v1/auth/login", login), makeEnv());
    expect(res.status).toBe(401);
    const rec = JSON.parse(calls.find((c) => c.url.endsWith("auth_guard_record"))!.init.body as string);
    expect(rec.p_success).toBe(false);
  });

  it("returns 429 on the failure that triggers the lockout", async () => {
    mockFetch((url) => {
      if (url.endsWith("auth_guard_check")) return j(200, allowed);
      if (url.includes("/auth/v1/token")) return j(400, { error_code: "invalid_credentials" });
      return j(200, { allowed: false, reason: "account_locked", retry_after_seconds: 900 });
    });
    const res = await worker.fetch(post("/v1/auth/login", login), makeEnv());
    expect(res.status).toBe(429);
  });

  it("does not count captcha failures as password failures", async () => {
    mockFetch((url) => {
      if (url.endsWith("auth_guard_check")) return j(200, allowed);
      if (url.includes("/auth/v1/token")) return j(400, { error_code: "captcha_failed" });
      return j(200, allowed);
    });
    const res = await worker.fetch(post("/v1/auth/login", login), makeEnv());
    expect(res.status).toBe(400);
    expect(calls.some((c) => c.url.endsWith("auth_guard_record"))).toBe(false);
  });

  it("is rate limited per IP by the Cloudflare binding", async () => {
    mockFetch(() => j(500, {}));
    const res = await worker.fetch(post("/v1/auth/login", login), makeEnv({ AUTH_LIMITER: limiter(false) }));
    expect(res.status).toBe(429);
    expect(calls.length).toBe(0);
  });

  it("validates input", async () => {
    mockFetch(() => j(500, {}));
    const res = await worker.fetch(post("/v1/auth/login", { email: "nope", password: "x", captchaToken: "t" }), makeEnv());
    expect(res.status).toBe(400);
    const big = await worker.fetch(post("/v1/auth/login", { ...login, password: "x".repeat(20000) }), makeEnv());
    expect(big.status).toBe(413);
  });
});

describe("signup & recover avoid account enumeration", () => {
  it("signup returns the same message for existing emails", async () => {
    mockFetch(() => j(422, { error_code: "user_already_exists" }));
    const res = await worker.fetch(post("/v1/auth/signup", { email: "a@b.co", password: "longenough1", captchaToken: "t" }), makeEnv());
    expect(res.status).toBe(200);
  });
  it("signup enforces a minimum password length", async () => {
    mockFetch(() => j(200, {}));
    const res = await worker.fetch(post("/v1/auth/signup", { email: "a@b.co", password: "short", captchaToken: "t" }), makeEnv());
    expect(res.status).toBe(400);
  });
  it("recover always returns 200", async () => {
    mockFetch(() => j(404, {}));
    const res = await worker.fetch(post("/v1/auth/recover", { email: "a@b.co", captchaToken: "t" }), makeEnv());
    expect(res.status).toBe(200);
  });
});

describe("inquiries", () => {
  const inquiry = { name: "Sam", email: "sam@example.com", subject: "Plans", message: "What plans do you offer?", captchaToken: "t" };

  it("verifies Turnstile then inserts with hashed IP and user id", async () => {
    mockFetch((url) => {
      if (url.includes("turnstile")) return j(200, { success: true });
      if (url.endsWith("/auth/v1/user")) return j(200, { id: "0b8a3c1e-1d2f-4a5b-9c6d-7e8f9a0b1c2d" });
      if (url.endsWith("/rest/v1/inquiries")) return new Response(null, { status: 201 });
      return j(500, {});
    });
    const res = await worker.fetch(post("/v1/inquiries", inquiry, { Authorization: "Bearer user-jwt" }), makeEnv());
    expect(res.status).toBe(201);
    const row = JSON.parse(calls.find((c) => c.url.endsWith("/rest/v1/inquiries"))!.init.body as string);
    expect(row.user_id).toBe("0b8a3c1e-1d2f-4a5b-9c6d-7e8f9a0b1c2d");
    expect(row.source_ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.category).toBe("general");
  });

  it("rejects failed Turnstile without inserting", async () => {
    mockFetch((url) => (url.includes("turnstile") ? j(200, { success: false }) : j(201, {})));
    const res = await worker.fetch(post("/v1/inquiries", inquiry), makeEnv());
    expect(res.status).toBe(400);
    expect(calls.some((c) => c.url.endsWith("/rest/v1/inquiries"))).toBe(false);
  });

  it("silently drops honeypot submissions", async () => {
    mockFetch(() => j(500, {}));
    const res = await worker.fetch(post("/v1/inquiries", { ...inquiry, website: "http://spam" }), makeEnv());
    expect(res.status).toBe(200);
    expect(calls.length).toBe(0);
  });

  it("rejects unknown categories", async () => {
    mockFetch(() => j(200, { success: true }));
    const res = await worker.fetch(post("/v1/inquiries", { ...inquiry, category: "hack" }), makeEnv());
    expect(res.status).toBe(400);
  });
});
