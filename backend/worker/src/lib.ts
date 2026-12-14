/** Shared helpers for the gateway routes. */

export interface Env {
  SUPABASE_URL: string;
  /** Supabase *secret* key (sb_secret_...). Never ship to browsers. */
  SUPABASE_SECRET_KEY: string;
  /** Turnstile secret, used only to verify inquiry-form tokens. */
  TURNSTILE_SECRET_KEY: string;
  /** Random string; IPs are stored only as salted hashes. */
  IP_HASH_SALT: string;
  /** Comma-separated list, e.g. "https://app.example.com,https://example.com" */
  ALLOWED_ORIGINS: string;
  AUTH_LIMITER: RateLimit;
  INQUIRY_LIMITER: RateLimit;
  /** Per-IP limit on billing routes (checkout, portal). */
  BILLING_LIMITER: RateLimit;
  /** Stripe secret key (sk_live_... / sk_test_... or a restricted rk_ key). Never ship to browsers. */
  STRIPE_SECRET_KEY: string;
  /** Signing secret of the Stripe webhook endpoint (whsec_...). */
  STRIPE_WEBHOOK_SECRET: string;
  /** Public site address, e.g. "https://between-the-lines-performance.vercel.app". Used for Stripe return links. */
  SITE_URL: string;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
export const MAX_BODY_BYTES = 16 * 1024;
export const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{2,63}$/;
export const INQUIRY_CATEGORIES = new Set(["general", "billing", "subscription", "program", "technical", "other"]);

export class HttpError extends Error {
  constructor(public status: number, message: string, public headers: Record<string, string> = {}) {
    super(message);
  }
}

export function allowedOrigins(env: Env): string[] {
  return env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
}

export function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("Origin");
  if (origin && allowedOrigins(env).includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    };
  }
  return { Vary: "Origin" };
}

export const SECURITY_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

export function json(req: Request, env: Env, status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...SECURITY_HEADERS, ...corsHeaders(req, env), ...extra },
  });
}

export function clientIp(req: Request): string {
  // Set by Cloudflare's edge; cannot be spoofed by the client.
  return req.headers.get("CF-Connecting-IP") ?? "0.0.0.0";
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  if (!(req.headers.get("Content-Type") ?? "").includes("application/json")) {
    throw new HttpError(415, "Expected application/json");
  }
  const declared = Number(req.headers.get("Content-Length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, "Request too large");
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "Request too large");
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw new HttpError(400, "Invalid JSON body");
}

export function str(body: Record<string, unknown>, key: string, { min = 0, max = 1000, required = true } = {}): string {
  const v = body[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new HttpError(400, `Missing field: ${key}`);
    return "";
  }
  if (typeof v !== "string") throw new HttpError(400, `Invalid field: ${key}`);
  const t = v.trim();
  if (t.length < min || t.length > max) throw new HttpError(400, `Invalid length: ${key}`);
  return t;
}

export function email(body: Record<string, unknown>): string {
  const e = str(body, "email", { max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(e)) throw new HttpError(400, "Invalid email");
  return e;
}

export async function rateLimit(limiter: RateLimit, key: string): Promise<void> {
  const { success } = await limiter.limit({ key });
  if (!success) throw new HttpError(429, "Too many requests. Please slow down.", { "Retry-After": "60" });
}

// ---------------------------------------------------------------------------
// Supabase calls (server-side, secret key, real client IP forwarded)
// ---------------------------------------------------------------------------
export function supabaseHeaders(env: Env, ip: string): Record<string, string> {
  return {
    apikey: env.SUPABASE_SECRET_KEY,
    "Content-Type": "application/json",
    // Lets Supabase Auth rate-limit by the END USER's IP instead of Cloudflare's.
    // Enable "IP Address Forwarding" in Supabase Auth > Rate Limits.
    "Sb-Forwarded-For": ip,
  };
}

export interface AuthUser {
  id: string;
  email: string | null;
}

/** Resolves the caller's Supabase access token to a user, or null if missing/invalid/expired. */
export async function userFromBearer(req: Request, env: Env, ip: string): Promise<AuthUser | null> {
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ") || auth.length > 8192) return null;
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { ...supabaseHeaders(env, ip), Authorization: auth },
  });
  if (!res.ok) return null;
  const user = (await res.json().catch(() => ({}))) as { id?: unknown; email?: unknown };
  if (typeof user.id !== "string" || !UUID_RE.test(user.id)) return null;
  return { id: user.id, email: typeof user.email === "string" ? user.email : null };
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
