// The consent and liability form: emails the link, shows the form, saves the signatures, then makes the athlete's account.
// verify_jwt is off because people sign before they have an account. A form is only reachable with its private link.
// The rules (who can sign, what's required, one email per link) live in the database functions this calls.
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.10.1";
import { coachMail, copyMail, formMail, loginMail, parentMail, type Account, type Signed } from "./mail.ts";

const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const PAGE = "https://between-the-lines-performance.vercel.app/consent.html#";
const SETUP = "https://between-the-lines-performance.vercel.app/setup.html#";
const GMAIL = "betweenthelinesperformance@gmail.com";

class Fail extends Error { constructor(public status: number, message: string) { super(message); } }
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
const hashOf = (t: unknown) => { if (typeof t !== "string" || !/^[0-9a-f]{64}$/.test(t)) throw new Fail(404, "This link isn't valid. Ask Charlie for a new one."); return sha(t); };

// Messages raised on purpose by the database (P0001) are written for people. Anything else stays in the logs.
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error?.code === "P0001") throw new Fail(400, error.message);
  if (error) { console.error(name, error); throw new Fail(500, "Something went wrong. Try again."); }
  return data as T;
}

async function send(to: string, mail: { subject: string; text: string; html?: string }) {
  const pass = (Deno.env.get("GMAIL_APP_PASSWORD") ?? "").replace(/\s/g, "");
  if (!pass) { console.error("email not set up"); return false; }
  try {
    const post = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: GMAIL, pass }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000 });
    await post.sendMail({ from: { name: "Between the Lines Performance", address: GMAIL }, to: { name: "", address: to }, ...mail });
    return true;
  } catch (e) { console.error("email failed:", (e as any)?.code, (e as any)?.responseCode); return false; }
}

async function emailForm(token: string) {
  const hash = await hashOf(token);
  const form = await rpc<{ id: string; email: string; name: string | null } | null>("form_claim_email", { p_hash: hash });
  if (!form) return false;
  const sent = await send(form.email, formMail({ name: form.name, url: PAGE + token }));
  // Left unmarked, the coach's list says it didn't go out and offers to send it again.
  if (!sent) { const { error } = await db.from("consent_forms").update({ emailed_at: null }).eq("id", form.id).is("signed_at", null); if (error) console.error(error); }
  return sent;
}

// Makes the athlete's account from a signed form and emails the link to choose a password. A parent gets a link to their own sign-in.
// Nobody gets into an account from the form itself, only through a link sent to that account's own email address.
// Never throws: the signature is already saved, and the coach's list still offers Give access if this didn't work.
async function openAccount(s: Signed): Promise<Account> {
  const must = <T>(r: { data: T; error: unknown }): T => { if (r.error) throw r.error; return r.data; };
  const invites = () => db.from("invites"), days = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
  let inviteId = "", userId = "";
  try {
    if (s.invited) return { state: "invited" };
    // An account or a setup link that's already there is left alone, whoever filled in this form.
    if (must(await db.from("profiles").select("id").eq("email", s.athlete_email).limit(1))!.length) return { state: "exists" };
    if (must(await invites().select("id").eq("email", s.athlete_email).eq("purpose", "invite").is("used_at", null).limit(1))!.length) return { state: "invited" };
    // Accounts are only ever made from an invite, so this one is made and used up in one go.
    inviteId = must(await invites().insert({ email: s.athlete_email, full_name: s.athlete_name, date_of_birth: s.date_of_birth, token_hash: await sha(newToken()), accepting_at: new Date().toISOString() }).select("id").single())!.id;
    const made = await db.auth.admin.createUser({ email: s.athlete_email, password: newToken(), email_confirm: true });
    if (made.error) throw made.error;
    userId = made.data.user.id;
    must(await invites().update({ used_at: new Date().toISOString(), accepted_by: userId }).eq("id", inviteId));
    const token = newToken();
    must(await invites().insert({ purpose: "reset", email: s.athlete_email, full_name: s.athlete_name, accepted_by: userId, expires_at: days(14), token_hash: await sha(token) }));
    const mails = [send(s.athlete_email, loginMail(s, `${SETUP}${token}.new`))];
    if (s.minor) {
      const own = newToken();
      must(await invites().insert({ email: s.signer_email, full_name: s.signer_name, athlete_invite_id: inviteId, relationship: s.relationship, token_hash: await sha(own) }));
      mails.push(send(s.signer_email, parentMail(s, `${SETUP}${own}.new`)));
    }
    const [athlete, parent] = await Promise.all(mails);
    return { state: "made", athlete, parent };
  } catch (e) {
    console.error("account not made:", (e as any)?.code, (e as any)?.message);
    if (userId) return { state: "made", athlete: false, parent: false };
    if (inviteId) await invites().delete().eq("id", inviteId);
    return { state: "failed" };
  }
}

async function requireStaff(req: Request) {
  const { data } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
  if (!data?.user) throw new Fail(401, "Sign in again.");
  const { data: p } = await db.from("profiles").select("role, is_suspended").eq("id", data.user.id).maybeSingle();
  if (!p || p.is_suspended || !["coach", "admin"].includes(p.role)) throw new Fail(403, "Coaches only.");
}

const actions: Record<string, (req: Request, b: any) => Promise<unknown>> = {
  // Called by the database right after an inquiry is saved.
  send: async (_req, b) => ({ sent: await emailForm(b.token) }),
  peek: async (_req, b) => await rpc("form_peek", { p_hash: await hashOf(b.token) }),
  async sign(req, b) {
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
    const s = await rpc<Signed>("form_sign", { p_hash: await hashOf(b.token), p: b.form ?? {}, p_ip_hash: ip ? await sha(SERVICE + ip) : null, p_user_agent: req.headers.get("user-agent") });
    // The signature is saved by now, so an email that fails can't lose it.
    const account = await openAccount(s);
    const [copied] = await Promise.all([send(s.signer_email, copyMail(s)), send(GMAIL, coachMail(s, account))]);
    return { signed: true, copied, email: s.signer_email, athlete_email: s.athlete_email, account };
  },
  // Asked by the account setup page before it shows the password step.
  needed: async (_req, b) => ({ needed: await rpc<boolean>("form_needed", { p_invite_hash: await hashOf(b.invite) }) }),
  // From an account setup link, for someone who was added without signing first.
  async start(_req, b) {
    const token = newToken();
    return { token: (await rpc<boolean>("form_start", { p_invite_hash: await hashOf(b.invite), p_hash: await sha(token) })) ? token : null };
  },
  async resend(req, b) {
    await requireStaff(req);
    const token = newToken();
    await rpc("form_renew", { p_id: String(b.id ?? ""), p_hash: await sha(token) });
    return { sent: await emailForm(token), url: PAGE + token };
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    if (req.method !== "POST") throw new Fail(405, "Not allowed.");
    const body = await req.json().catch(() => ({}));
    const run = Object.hasOwn(actions, body?.action) ? actions[body.action] : null;
    if (!run) throw new Fail(400, "Unknown request.");
    return json(await run(req, body));
  } catch (e) {
    if (e instanceof Fail) return json({ message: e.message }, e.status);
    console.error(e);
    return json({ message: "Something went wrong. Try again." }, 500);
  }
});
