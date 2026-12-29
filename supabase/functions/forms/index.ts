// Onboarding, in this order: email the paperwork, save the signatures, email the signed form to Charlie and the signer,
// make the athlete's account, then email the link to create a password.
// verify_jwt is off because people sign before they have an account. A form is only reachable with its private link.
// The rules (who can sign, what's required, one email per link) live in the database functions this calls.
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.10.1";
import { LOGIN, coachMail, copyMail, inviteMail, isMinorForm, parentMail, passwordMail, troubleMail, type Mail, type Signed } from "./mail.ts";
import { blankForm, makePdf, pageDoc, signedForm } from "./pdf.ts";

const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const SITE = "https://between-the-lines-performance.vercel.app/", PAGE = `${SITE}consent.html#`, SETUP = `${SITE}setup.html#`;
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

// Unwraps a database reply. Whatever went wrong stays in the logs.
const must = <T>(r: { data: T; error: unknown }): T => { if (r.error) { console.error(r.error); throw new Fail(500, "Something went wrong. Try again."); } return r.data; };
const days = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const isMinor = (dob: string) => { const d = new Date(`${dob}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 18); return d.getTime() > Date.now(); };

type File = { filename: string; content: Uint8Array; contentType: string };
const pdfFile = (name: string, content: Uint8Array): File => ({ filename: `${name.replace(/[^\p{L}\p{N}' -]/gu, "")}.pdf`, content, contentType: "application/pdf" });
async function send(to: string, mail: Mail, attachments: File[] = []) {
  const pass = (Deno.env.get("GMAIL_APP_PASSWORD") ?? "").replace(/\s/g, "");
  if (!pass) { console.error("email not set up"); return false; }
  try {
    const post = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: GMAIL, pass }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000 });
    await post.sendMail({ from: { name: "Between the Lines Performance", address: GMAIL }, to: { name: "", address: to }, ...mail, ...(attachments.length && { attachments }) });
    return true;
  } catch (e) { console.error("email failed:", (e as any)?.code, (e as any)?.responseCode); return false; }
}

// Everything to read before signing: the consent form, and the website's terms, privacy and policies pages.
// Never throws. If a page can't be read the email still goes, because all of it can be read online too.
async function paperwork(): Promise<File[]> {
  try {
    const form = must(await db.from("agreement_documents").select("title, body, version").eq("code", "training-consent").eq("is_active", true).order("version", { ascending: false }).limit(1))![0];
    const page = async (name: string, file: string) => {
      const r = await fetch(SITE + file, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`${file}: ${r.status}`);
      return pdfFile(name, await makePdf(pageDoc(await r.text())));
    };
    return await Promise.all([blankForm(form).then((f) => pdfFile("1 Consent and liability form", f)), page("2 Terms of Service", "terms.html"), page("3 Privacy Policy", "privacy.html"), page("4 Policies", "policies.html")]);
  } catch (e) { console.error("paperwork not attached:", e); return []; }
}

async function emailForm(token: string) {
  const form = await rpc<{ id: string; email: string; name: string | null } | null>("form_claim_email", { p_hash: await hashOf(token) });
  if (!form) return false;
  const row = must(await db.from("consent_forms").select("invite_id").eq("id", form.id).single())!;
  const kid = row.invite_id ? must(await db.from("invites").select("full_name, date_of_birth, used_at").eq("id", row.invite_id).maybeSingle()) : null;
  const files = await paperwork();
  const sent = await send(form.email, inviteMail({ name: form.name, url: PAGE + token, athlete: kid ? kid.full_name || "Athlete" : null, parent: !!kid?.date_of_birth && isMinor(kid.date_of_birth), member: !!kid?.used_at, attached: !!files.length }), files);
  // Left unmarked, the coach's list says it didn't go out and offers to send it again.
  if (!sent) { const { error } = await db.from("consent_forms").update({ emailed_at: null }).eq("id", form.id).is("signed_at", null); if (error) console.error(error); }
  return sent;
}

// A signed form, with the exact words that were signed.
async function loadSigned(by: "id" | "token_hash", value: string): Promise<Signed> {
  const f: any = must(await db.from("consent_forms").select("*").eq(by, value).not("signed_at", "is", null).maybeSingle());
  if (!f) throw new Fail(404, "That form isn't signed yet.");
  const d = must(await db.from("agreement_documents").select("title, body").eq("code", f.document_code).eq("version", f.document_version).single())!;
  // Version 1 had one signature for everyone.
  return { ...f, athlete_signature: f.athlete_signature ?? (f.signer_relationship === "self" ? f.signer_name : "Not asked for in this version"), title: d.title, body: d.body };
}

type Account = { state: "made" | "exists" | "invited" | "failed"; athlete?: boolean; parent?: boolean };
const profileId = async (email: string) => must(await db.from("profiles").select("id").eq("email", email).limit(1))![0]?.id as string | undefined;

// Someone who already has an account: keep the form with it, but only when Charlie sent it to them, or it was sent to their own or their parent's address.
// Otherwise anyone could put a form on someone else's account.
async function keepWithAccount(s: Signed, athlete: string, sentByCoach: boolean) {
  if (s.athlete_id) return;
  const parents = must(await db.from("guardian_links").select("guardian_id").eq("athlete_id", athlete).eq("status", "active"))!.map((g: any) => g.guardian_id);
  const own = must(await db.from("profiles").select("email").in("id", [athlete, ...parents]))!.some((p: any) => p.email === s.email);
  if (sentByCoach || own) must(await db.from("consent_forms").update({ athlete_id: athlete }).eq("id", s.id));
}

// Makes the athlete's account from a signed form and emails the link to create a password. A parent gets a link to their own sign-in.
// Nobody gets into an account from the form itself, only through a link sent to that account's own email address.
// Never throws: the signature is already saved, and the coach's list still offers Create account if this didn't work.
async function openAccount(s: Signed): Promise<Account> {
  const invites = () => db.from("invites");
  let inviteId = "", userId = "", fresh = false;
  try {
    // Someone Charlie added already has an invite, which holds their team and first program. The form was emailed to them or their parent.
    let invite: any = s.invite_id ? must(await invites().select("id, used_at, accepted_by").eq("id", s.invite_id).maybeSingle()) : null;
    const had = invite?.used_at ? invite.accepted_by : await profileId(s.athlete_email);
    if (had) { await keepWithAccount(s, had, !!invite); return { state: "exists" }; }
    if (!invite) {
      // They're waiting on Charlie's invite but used another link, like one from the contact page. It only counts if it went to them or their parent.
      const waiting: any = must(await invites().select("id").eq("email", s.athlete_email).eq("purpose", "invite").is("athlete_invite_id", null).is("used_at", null).limit(1))![0];
      if (waiting) {
        const family = must(await invites().select("email").or(`id.eq.${waiting.id},athlete_invite_id.eq.${waiting.id}`))!.map((i: any) => i.email);
        if (!family.includes(s.email)) return { state: "invited" };
        invite = waiting;
        must(await db.from("consent_forms").update({ invite_id: invite.id }).eq("id", s.id));
      }
    }
    // Accounts are only ever made from an invite. It's used up right away, so its own link stops working.
    if (invite) must(await invites().update({ full_name: s.athlete_name, accepting_at: new Date().toISOString(), expires_at: days(14) }).eq("id", invite.id).is("used_at", null));
    else { invite = must(await invites().insert({ email: s.athlete_email, full_name: s.athlete_name, date_of_birth: s.date_of_birth, token_hash: await sha(newToken()), accepting_at: new Date().toISOString() }).select("id").single()); fresh = true; }
    inviteId = invite.id;
    const made = await db.auth.admin.createUser({ email: s.athlete_email, password: newToken(), email_confirm: true });
    if (made.error) throw made.error;
    userId = made.data.user.id;
    must(await invites().update({ used_at: new Date().toISOString(), accepted_by: userId }).eq("id", inviteId));
    const token = newToken();
    must(await invites().insert({ purpose: "reset", email: s.athlete_email, full_name: s.athlete_name, accepted_by: userId, expires_at: days(14), token_hash: await sha(token) }));
    const mails = [send(s.athlete_email, passwordMail(s, `${SETUP}${token}.new`))];
    if (isMinorForm(s)) {
      const own = newToken(), link = { token_hash: await sha(own), full_name: s.signer_name, relationship: s.signer_relationship, expires_at: days(14) };
      const there = must(await invites().update(link).eq("athlete_invite_id", inviteId).eq("email", s.signer_email).is("used_at", null).select("id"));
      if (!there!.length) must(await invites().insert({ ...link, email: s.signer_email, athlete_invite_id: inviteId }));
      mails.push(send(s.signer_email, parentMail(s, `${SETUP}${own}.new`)));
    }
    const [athlete, parent] = await Promise.all(mails);
    return { state: "made", athlete, parent };
  } catch (e) {
    console.error("account not made:", (e as any)?.code, (e as any)?.message);
    if (userId) return { state: "made", athlete: false, parent: false };
    if (fresh && inviteId) await invites().delete().eq("id", inviteId);
    return { state: "failed" };
  }
}
const inTrouble = (a: Account) => a.state === "failed" || a.athlete === false || a.parent === false;

// A new form for someone Charlie added. Under 18 it goes to the parent, and they fill it out together.
async function emailInvited(inviteId: string) {
  const i: any = must(await db.from("invites").select("id, email, full_name, date_of_birth").eq("id", inviteId).eq("role", "client").eq("purpose", "invite").is("athlete_invite_id", null).maybeSingle());
  if (!i?.date_of_birth) throw new Fail(404, "Athlete not found.");
  const parent: any = isMinor(i.date_of_birth) ? must(await db.from("invites").select("email, full_name, accepted_by").eq("athlete_invite_id", i.id).order("created_at").limit(1))![0] : null;
  if (parent?.accepted_by) Object.assign(parent, must(await db.from("profiles").select("email, full_name").eq("id", parent.accepted_by).maybeSingle()));
  if (isMinor(i.date_of_birth) && !parent) throw new Fail(400, "Add a parent or guardian first. They sign the paperwork with the athlete.");
  const token = newToken(), to = parent ?? i;
  must(await db.from("consent_forms").delete().eq("invite_id", i.id).is("signed_at", null));
  must(await db.from("consent_forms").insert({ token_hash: await sha(token), email: to.email, name: to.full_name, invite_id: i.id }));
  return { sent: await emailForm(token), email: to.email, url: PAGE + token };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
const address = (v: unknown, who: string) => { const e = text(v, 254).toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Fail(400, `Enter a valid email for the ${who}.`); return e; };

async function userOf(req: Request) {
  const { data } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
  if (!data?.user) throw new Fail(401, "Sign in again.");
  const p = must(await db.from("profiles").select("id, role, is_suspended").eq("id", data.user.id).maybeSingle());
  if (!p || p.is_suspended) throw new Fail(403, "This account can't do that.");
  return { id: p.id as string, staff: ["coach", "admin"].includes(p.role) };
}
async function requireStaff(req: Request) {
  const me = await userOf(req);
  if (!me.staff) throw new Fail(403, "Coaches only.");
  return me;
}

const actions: Record<string, (req: Request, b: any) => Promise<unknown>> = {
  // Called by the database right after an inquiry is saved.
  send: async (_req, b) => ({ sent: await emailForm(b.token) }),
  // Practice copies of all five emails with a made-up athlete, sent to the address on an unsigned form. Like send, it needs a link that hasn't been emailed yet,
  // so only someone with database access can start it. How to: supabase/README.md.
  async practice(_req, b) {
    const form = await rpc<{ email: string; name: string | null } | null>("form_claim_email", { p_hash: await hashOf(b.token) });
    if (!form) return { sent: false };
    const d = must(await db.from("agreement_documents").select("title, body, version").eq("code", "training-consent").eq("is_active", true).order("version", { ascending: false }).limit(1))![0];
    const s: Signed = { id: "practice-copy", email: "", invite_id: null, athlete_id: null, athlete_name: "Jordan Smith", athlete_email: "jordan@example.com", athlete_signature: "Jordan Smith", date_of_birth: "2011-03-04", signer_name: "Pat Smith", signer_email: "pat@example.com", signer_relationship: "parent", emergency_name: "Alex Smith", emergency_phone: "410-555-0100", signed_at: new Date().toISOString(), document_version: d.version, title: d.title, body: d.body };
    const files = await paperwork(), signed = [pdfFile("Signed consent form Jordan Smith", await signedForm(s))];
    const mails: [Mail, File[]][] = [[inviteMail({ name: "Pat", url: PAGE + b.token, athlete: s.athlete_name, parent: true, attached: !!files.length }), files], [coachMail(s, false), signed], [copyMail(s, false), signed], [passwordMail(s, LOGIN), []], [parentMail(s, LOGIN), []]];
    const sent = [];
    for (const [n, [mail, attached]] of mails.entries()) sent.push(await send(form.email, { ...mail, subject: `Practice ${n + 1} of ${mails.length}: ${mail.subject}` }, attached)); // one at a time, so they arrive in order
    return { sent, attached: files.length };
  },
  peek: async (_req, b) => await rpc("form_peek", { p_hash: await hashOf(b.token) }),
  async sign(req, b) {
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
    const hash = await hashOf(b.token);
    await rpc("form_sign", { p_hash: hash, p: b.form ?? {}, p_ip_hash: ip ? await sha(SERVICE + ip) : null, p_user_agent: req.headers.get("user-agent") });
    // The signature is saved by now, so nothing below can lose it. The signed form goes out first, then the password email.
    const s = await loadSigned("token_hash", hash), known = !!(await profileId(s.athlete_email).catch(() => undefined));
    const files = await signedForm(s).then((f) => [pdfFile(`Signed consent form ${s.athlete_name}`, f)]).catch((e) => { console.error("signed form not attached:", e); return []; });
    const [copied] = await Promise.all([files.length ? send(s.signer_email, copyMail(s, known), files) : false, send(GMAIL, coachMail(s, known, !!files.length), files)]);
    const account = await openAccount(s);
    if (inTrouble(account)) await send(GMAIL, troubleMail(s, account.state === "made"));
    return { signed: true, copied, email: s.signer_email, athlete_email: s.athlete_email, account };
  },
  // Charlie adds an athlete: they're saved with a parent if under 18, and the paperwork goes out. The account comes after it's signed.
  async invite(req, b) {
    const me = await requireStaff(req), full_name = text(b.full_name, 120), email = address(b.email, "athlete"), dob = text(b.date_of_birth, 10);
    if (!full_name) throw new Fail(400, "Enter the athlete's name.");
    const age = (Date.now() - Date.parse(dob)) / 31557600000;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || !(age >= 5 && age <= 100)) throw new Fail(400, "Enter the athlete's date of birth.");
    const parent = isMinor(dob) ? { email: address(b.guardian_email, "parent or guardian"), full_name: text(b.guardian_name, 120) } : null;
    if (parent && !parent.full_name) throw new Fail(400, "Enter the parent or guardian's name.");
    if (parent?.email === email) throw new Fail(400, "The parent needs a different email from the athlete.");
    if (await profileId(email)) throw new Fail(409, "An account with that email already exists.");
    if (must(await db.from("invites").select("id").eq("email", email).eq("purpose", "invite").is("used_at", null).is("athlete_invite_id", null).limit(1))!.length) throw new Fail(409, "That athlete is already waiting to set up. Use Send paperwork again instead.");
    const add = async (row: Record<string, unknown>) => must(await db.from("invites").insert({ ...row, created_by: me.id, token_hash: await sha(newToken()) }).select("id").single())!.id as string;
    const id = await add({ email, full_name, date_of_birth: dob });
    if (parent) await add({ ...parent, athlete_invite_id: id, relationship: "parent" });
    // Already signed, like someone from the contact page whose account was held up.
    const signed: any = must(await db.from("consent_forms").select("id").eq("invite_id", id).not("signed_at", "is", null).limit(1))![0];
    return { invite_id: id, ...(signed ? { signed: true } : await emailInvited(id)) };
  },
  // Sends the paperwork again to someone waiting, or for the first time to an athlete who already has an account.
  async invite_again(req, b) {
    await requireStaff(req);
    const find = db.from("invites").select("id, accepted_by").eq("purpose", "invite").eq("role", "client").is("athlete_invite_id", null);
    const i: any = must(await (b.user_id ? find.eq("accepted_by", text(b.user_id, 36)) : find.eq("id", text(b.invite_id, 36))).limit(1))![0];
    if (!i) throw new Fail(404, "Athlete not found.");
    // The form is filled in from the invite, so it has to match the account as it is today.
    if (i.accepted_by) must(await db.from("invites").update(must(await db.from("profiles").select("email, full_name, date_of_birth").eq("id", i.accepted_by).single())!).eq("id", i.id));
    return await emailInvited(i.id);
  },
  // Makes the account for a signed form when that didn't work the first time.
  async open(req, b) {
    await requireStaff(req);
    const s = await loadSigned("id", text(b.id, 36)), account = await openAccount(s);
    if (account.state === "failed") throw new Fail(500, "The account couldn't be created. Try again in a few minutes.");
    return { account, athlete_email: s.athlete_email };
  },
  // The signed form as a PDF: for coaches, the athlete it belongs to, and that athlete's parents.
  async download(req, b) {
    const me = await userOf(req), s = await loadSigned("id", text(b.id, 36));
    const mine = me.staff || (!!s.athlete_id && (s.athlete_id === me.id || !!must(await db.from("guardian_links").select("athlete_id").eq("athlete_id", s.athlete_id).eq("guardian_id", me.id).eq("status", "active").limit(1))!.length));
    if (!mine) throw new Fail(404, "Form not found.");
    const f = pdfFile(`Signed consent form ${s.athlete_name}`, await signedForm(s));
    let raw = ""; for (const x of f.content) raw += String.fromCharCode(x);
    return { name: f.filename, pdf: btoa(raw) };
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
