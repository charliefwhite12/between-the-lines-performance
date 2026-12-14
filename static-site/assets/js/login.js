import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { CONFIG } from "./config.js";

const supabase = createClient(CONFIG.supabaseUrl, CONFIG.supabasePublishableKey, {
  auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const signedOut = document.getElementById("signed-out");
const signedIn = document.getElementById("signed-in");
const form = document.getElementById("login-form");
const status = document.getElementById("login-status");
const button = form.querySelector("button[type=submit]");

function setStatus(text, kind) {
  status.textContent = text;
  status.className = `status ${kind ?? ""}`;
}

// ---- Google (OAuth, PKCE): straight to Supabase Auth ----
document.getElementById("google").addEventListener("click", async () => {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${location.origin}${location.pathname}` },
  });
  if (error) setStatus("Google sign-in isn't available right now. Use your email instead.", "error");
});

// ---- Email + password: through the Between the Lines gateway (lockout + rate limits) ----
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const captchaToken = data["cf-turnstile-response"];
  if (!captchaToken) return setStatus("Complete the security check, then sign in.", "error");

  button.disabled = true;
  setStatus("Signing in…");
  try {
    const res = await fetch(`${CONFIG.gatewayUrl}/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: data.email, password: data.password, captchaToken }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      await supabase.auth.setSession({ access_token: body.access_token, refresh_token: body.refresh_token });
      setStatus("");
      form.reset();
    } else if (res.status === 429) {
      const mins = Math.ceil(Number(res.headers.get("Retry-After") ?? 900) / 60);
      setStatus(`Too many sign-in attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}, or sign in with Google.`, "error");
    } else {
      setStatus(body.message ?? "Sign-in failed. Check your email and password.", "error");
    }
  } catch {
    setStatus("Can't reach the server. Try again shortly.", "error");
  } finally {
    button.disabled = false;
    window.turnstile?.reset();
  }
});

document.getElementById("sign-out").addEventListener("click", () => supabase.auth.signOut());

// ---- Signed-in view: prescribed programs (RLS returns only this athlete's) ----
async function showAccount(session) {
  signedOut.hidden = !!session;
  signedIn.hidden = !session;
  if (!session) return;

  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", session.user.id).maybeSingle();
  document.getElementById("athlete-name").textContent = profile?.full_name || session.user.email;

  const list = document.getElementById("program-list");
  const { data: programs, error } = await supabase.from("my_programs").select("*").order("starts_at", { ascending: false });
  list.replaceChildren();
  if (error) {
    list.innerHTML = '<li>Programs couldn\'t load. Refresh the page to try again.</li>';
    return;
  }
  if (!programs.length) {
    list.innerHTML = '<li>No programs yet. Your coach will assign one after your first assessment. <a href="contact.html">Message Charlie</a> if you\'re waiting.</li>';
    return;
  }
  for (const p of programs) {
    const li = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent = p.title;
    const meta = document.createElement("span");
    const ends = p.ends_at ? ` · through ${new Date(p.ends_at).toLocaleDateString()}` : "";
    meta.textContent = `${p.prescription_status === "active" ? "Active" : p.prescription_status}${ends}`;
    li.append(title, meta);
    list.append(li);
  }
}

supabase.auth.onAuthStateChange((_event, session) => showAccount(session));
