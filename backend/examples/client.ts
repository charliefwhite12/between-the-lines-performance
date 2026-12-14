/**
 * Front-end usage example (any framework). Only PUBLIC values appear here:
 * the Supabase URL, the publishable key (sb_publishable_...), the Worker URL
 * and the Turnstile *site* key. Secrets live only in the Worker.
 *
 *   npm i @supabase/supabase-js
 */
import { createClient } from "@supabase/supabase-js";

const GATEWAY = "https://api.example.com"; // the Cloudflare Worker
export const supabase = createClient("https://enlpcdiroggufbimkdxd.supabase.co", "sb_publishable_9fL2bov3-VOfbV2Wm5e5SA_EBW_8m8s", {
  auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true },
});

// ---- Email + password: ALWAYS through the Worker (lockout + rate limits) ----
// `captchaToken` comes from the Turnstile widget rendered on the login form.
export async function signInWithPassword(email: string, password: string, captchaToken: string) {
  const res = await fetch(`${GATEWAY}/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, captchaToken }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.message ?? "Sign-in failed"); // 401 / 429 (+Retry-After)
  await supabase.auth.setSession({ access_token: body.access_token, refresh_token: body.refresh_token });
}

export async function signUp(email: string, password: string, fullName: string, captchaToken: string) {
  const res = await fetch(`${GATEWAY}/v1/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, fullName, captchaToken }),
  });
  return (await res.json()).message as string;
}

// ---- OAuth (Google / Apple / GitHub): straight to Supabase, PKCE flow ----
export function signInWithGoogle() {
  return supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${location.origin}/auth/callback` },
  });
}
// On /auth/callback:
export async function completeOAuth() {
  const code = new URL(location.href).searchParams.get("code");
  if (code) await supabase.auth.exchangeCodeForSession(code);
}

// ---- Data: RLS only returns what this user is authorized for ----
export const myPrograms = () => supabase.from("my_programs").select("*");
export const programModules = (programId: string) =>
  supabase.from("program_modules").select("id, position, title, content").eq("program_id", programId).order("position");
export const mySubscription = () => supabase.from("subscriptions").select("plan, status, current_period_end").maybeSingle();

// ---- Account saving ----
export const saveProgress = (moduleId: string, data: Record<string, unknown>, completed = false) =>
  supabase.from("module_progress").upsert({
    module_id: moduleId,
    data,
    completed_at: completed ? new Date().toISOString() : null,
  });
export async function updateProfile(fields: { full_name?: string; phone?: string; preferences?: object }) {
  const { data: { user } } = await supabase.auth.getUser();
  return supabase.from("profiles").update(fields).eq("id", user!.id);
}

// ---- Customer inquiry (works signed-in or anonymous) ----
export async function submitInquiry(
  form: { name: string; email: string; subject: string; message: string; category?: string },
  captchaToken: string,
) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${GATEWAY}/v1/inquiries`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
    body: JSON.stringify({ ...form, captchaToken, website: "" /* honeypot, keep hidden & empty */ }),
  });
  return (await res.json()).message as string;
}
