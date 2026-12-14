/**
 * Between the Lines Performance security gateway (Cloudflare Workers FREE plan).
 *
 * Sits in front of the sensitive, unauthenticated endpoints:
 *   POST /v1/auth/login     password sign-in with per-account + per-IP lockout
 *   POST /v1/auth/signup    sign-up (Turnstile forwarded to Supabase CAPTCHA)
 *   POST /v1/auth/recover   password reset email (no account enumeration)
 *   POST /v1/inquiries      customer inquiry form (Turnstile + rate limit)
 *   GET  /v1/health
 *
 * OAuth sign-in (Google, Apple, GitHub...) goes straight from the browser to
 * Supabase Auth with PKCE; authenticated data access goes straight to the
 * Supabase Data API, where Row Level Security enforces who can see what.
 */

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
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const MAX_BODY_BYTES = 16 * 1024;
const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{2,63}$/;
const INQUIRY_CATEGORIES = new Set(["general", "billing", "subscription", "program", "technical", "other"]);

class HttpError extends Error {
  constructor(public status: number, message: string, public headers: Record<string, string> = {}) {
    super(message);
  }
}

function allowedOrigins(env: Env): string[] {
  return env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
}

function corsHeaders(req: Request, env: Env): Record<string, string> {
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

const SECURITY_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

function json(req: Request, env: Env, status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...SECURITY_HEADERS, ...corsHeaders(req, env), ...extra },
  });
}

function clientIp(req: Request): string {
  // Set by Cloudflare's edge; cannot be spoofed by the client.
  return req.headers.get("CF-Connecting-IP") ?? "0.0.0.0";
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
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

function str(body: Record<string, unknown>, key: string, { min = 0, max = 1000, required = true } = {}): string {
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

function email(body: Record<string, unknown>): string {
  const e = str(body, "email", { max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(e)) throw new HttpError(400, "Invalid email");
  return e;
}

async function rateLimit(limiter: RateLimit, key: string): Promise<void> {
  const { success } = await limiter.limit({ key });
  if (!success) throw new HttpError(429, "Too many requests. Please slow down.", { "Retry-After": "60" });
}

// ---------------------------------------------------------------------------
// Supabase calls (server-side, secret key, real client IP forwarded)
// ---------------------------------------------------------------------------
function supabaseHeaders(env: Env, ip: string): Record<string, string> {
  return {
    apikey: env.SUPABASE_SECRET_KEY,
    "Content-Type": "application/json",
    // Lets Supabase Auth rate-limit by the END USER's IP instead of Cloudflare's.
    // Enable "IP Address Forwarding" in Supabase Auth > Rate Limits.
    "Sb-Forwarded-For": ip,
  };
}

interface GuardResult {
  allowed: boolean;
  reason: string | null;
  retry_after_seconds: number;
}

async function rpc<T>(env: Env, ip: string, fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: supabaseHeaders(env, ip),
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`rpc ${fn} failed: ${res.status}`);
  return (await res.json()) as T;
}

function lockedResponse(req: Request, env: Env, retryAfter: number): Response {
  // Deliberately identical for locked accounts, blocked IPs and unknown emails.
  return json(req, env, 429, { error: "too_many_attempts", message: "Too many sign-in attempts. Please try again later." }, {
    "Retry-After": String(Math.max(1, retryAfter)),
  });
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------
async function handleLogin(req: Request, env: Env): Promise<Response> {
  const ip = clientIp(req);
  await rateLimit(env.AUTH_LIMITER, `login:${ip}`);

  const body = await readJson(req);
  const userEmail = email(body);
  const password = str(body, "password", { min: 1, max: 256 });
  const captchaToken = str(body, "captchaToken", { max: 4096 });
  const ipHash = await sha256Hex(`${env.IP_HASH_SALT}:${ip}`);

  // 1) Is this account or IP currently locked out?
  const pre = await rpc<GuardResult>(env, ip, "auth_guard_check", { p_email: userEmail, p_ip_hash: ipHash });
  if (!pre.allowed) return lockedResponse(req, env, pre.retry_after_seconds);

  // 2) Forward to Supabase Auth. The Turnstile token is verified by Supabase
  //    itself (Auth > Attack Protection > CAPTCHA) — we must not consume it here.
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: supabaseHeaders(env, ip),
    body: JSON.stringify({ email: userEmail, password, gotrue_meta_security: { captcha_token: captchaToken } }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;

  if (res.ok) {
    await rpc<GuardResult>(env, ip, "auth_guard_record", { p_email: userEmail, p_ip_hash: ipHash, p_success: true });
    // Return only what the client needs to call supabase.auth.setSession().
    return json(req, env, 200, {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_in: data.expires_in,
      expires_at: data.expires_at,
      token_type: data.token_type,
      user: data.user,
    });
  }

  const code = String(data.error_code ?? data.error ?? "");
  if (code === "invalid_credentials" || code === "invalid_grant") {
    const post = await rpc<GuardResult>(env, ip, "auth_guard_record", { p_email: userEmail, p_ip_hash: ipHash, p_success: false });
    if (!post.allowed) return lockedResponse(req, env, post.retry_after_seconds);
    return json(req, env, 401, { error: "invalid_credentials", message: "Invalid email or password." });
  }
  if (res.status === 429) return lockedResponse(req, env, 60);
  if (code === "captcha_failed") {
    return json(req, env, 400, { error: "captcha_failed", message: "Please complete the security check again." });
  }
  if (code === "email_not_confirmed") {
    return json(req, env, 403, { error: "email_not_confirmed", message: "Please confirm your email address first." });
  }
  if (res.status === 403) {
    return json(req, env, 403, { error: "forbidden", message: "This account cannot sign in. Please contact support." });
  }
  console.error("unexpected auth response", res.status, code);
  return json(req, env, 502, { error: "auth_unavailable", message: "Sign-in is temporarily unavailable." });
}

async function handleSignup(req: Request, env: Env): Promise<Response> {
  const ip = clientIp(req);
  await rateLimit(env.AUTH_LIMITER, `signup:${ip}`);
  const body = await readJson(req);
  const userEmail = email(body);
  const password = str(body, "password", { min: 10, max: 256 });
  const fullName = str(body, "fullName", { max: 120, required: false });
  const captchaToken = str(body, "captchaToken", { max: 4096 });

  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/signup`, {
    method: "POST",
    headers: supabaseHeaders(env, ip),
    body: JSON.stringify({
      email: userEmail,
      password,
      data: fullName ? { full_name: fullName } : {},
      gotrue_meta_security: { captcha_token: captchaToken },
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const code = String(data.error_code ?? "");
  if (code === "captcha_failed") {
    return json(req, env, 400, { error: "captcha_failed", message: "Please complete the security check again." });
  }
  if (code === "weak_password") {
    return json(req, env, 400, { error: "weak_password", message: String(data.msg ?? "Password is too weak.") });
  }
  if (res.status === 429) return json(req, env, 429, { error: "rate_limited", message: "Please try again later." }, { "Retry-After": "60" });
  if (!res.ok && res.status >= 500) {
    return json(req, env, 502, { error: "auth_unavailable", message: "Sign-up is temporarily unavailable." });
  }
  // Same response whether or not the email already exists (no enumeration).
  return json(req, env, 200, { message: "Check your email to confirm your account." });
}

async function handleRecover(req: Request, env: Env): Promise<Response> {
  const ip = clientIp(req);
  await rateLimit(env.AUTH_LIMITER, `recover:${ip}`);
  const body = await readJson(req);
  const userEmail = email(body);
  const captchaToken = str(body, "captchaToken", { max: 4096 });

  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/recover`, {
    method: "POST",
    headers: supabaseHeaders(env, ip),
    body: JSON.stringify({ email: userEmail, gotrue_meta_security: { captcha_token: captchaToken } }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (data.error_code === "captcha_failed") {
    return json(req, env, 400, { error: "captcha_failed", message: "Please complete the security check again." });
  }
  return json(req, env, 200, { message: "If an account exists for that email, a reset link has been sent." });
}

async function verifyTurnstile(env: Env, token: string, ip: string): Promise<boolean> {
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET_KEY);
  form.append("response", token);
  form.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const out = (await res.json().catch(() => ({ success: false }))) as { success?: boolean };
  return out.success === true;
}

async function userIdFromBearer(req: Request, env: Env, ip: string): Promise<string | null> {
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { ...supabaseHeaders(env, ip), Authorization: auth },
  });
  if (!res.ok) return null; // treat bad/expired tokens as anonymous
  const user = (await res.json()) as { id?: string };
  return user.id ?? null;
}

async function handleInquiry(req: Request, env: Env): Promise<Response> {
  const ip = clientIp(req);
  await rateLimit(env.INQUIRY_LIMITER, `inquiry:${ip}`);
  const body = await readJson(req);

  // Honeypot: real users never see/fill this field.
  if (typeof body.website === "string" && body.website.length > 0) {
    return json(req, env, 200, { message: "Thanks! We'll be in touch." });
  }

  const captchaToken = str(body, "captchaToken", { max: 4096 });
  const inquiry = {
    name: str(body, "name", { min: 1, max: 120 }),
    email: email(body),
    subject: str(body, "subject", { min: 1, max: 200 }),
    message: str(body, "message", { min: 10, max: 5000 }),
    category: str(body, "category", { required: false, max: 20 }) || "general",
  };
  if (!INQUIRY_CATEGORIES.has(inquiry.category)) throw new HttpError(400, "Invalid category");

  if (!(await verifyTurnstile(env, captchaToken, ip))) {
    return json(req, env, 400, { error: "captcha_failed", message: "Please complete the security check again." });
  }

  const userId = await userIdFromBearer(req, env, ip);
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/inquiries`, {
    method: "POST",
    headers: { ...supabaseHeaders(env, ip), Prefer: "return=minimal" },
    body: JSON.stringify({
      ...inquiry,
      user_id: userId,
      source_ip_hash: await sha256Hex(`${env.IP_HASH_SALT}:${ip}`),
      user_agent: (req.headers.get("User-Agent") ?? "").slice(0, 512),
    }),
  });
  if (!res.ok) {
    console.error("inquiry insert failed", res.status, await res.text().catch(() => ""));
    return json(req, env, 502, { error: "unavailable", message: "Could not submit right now. Please try again." });
  }
  return json(req, env, 201, { message: "Thanks! We'll be in touch." });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
const ROUTES: Record<string, (req: Request, env: Env) => Promise<Response>> = {
  "POST /v1/auth/login": handleLogin,
  "POST /v1/auth/signup": handleSignup,
  "POST /v1/auth/recover": handleRecover,
  "POST /v1/inquiries": handleInquiry,
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const origin = req.headers.get("Origin");

    // Browsers always send Origin on cross-site POSTs: reject unknown sites.
    if (origin && !allowedOrigins(env).includes(origin)) {
      return json(req, env, 403, { error: "origin_not_allowed" });
    }
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...corsHeaders(req, env) } });
    }
    if (req.method === "GET" && url.pathname === "/v1/health") {
      return json(req, env, 200, { ok: true });
    }

    const handler = ROUTES[`${req.method} ${url.pathname}`];
    if (!handler) return json(req, env, 404, { error: "not_found" });

    try {
      return await handler(req, env);
    } catch (err) {
      if (err instanceof HttpError) {
        return json(req, env, err.status, { error: "bad_request", message: err.message }, err.headers);
      }
      console.error("unhandled", err);
      return json(req, env, 500, { error: "internal_error" });
    }
  },
} satisfies ExportedHandler<Env>;
