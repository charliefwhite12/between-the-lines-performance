// Billing: what a member pays for, cancelling it, and Stripe's messages about it.
// verify_jwt is off because Stripe calls /billing/stripe without a session. That path checks Stripe's signature instead,
// and everything else checks the caller's session here. The rules live in billing.ts.
// Secrets: STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET. Until the first is set, the page says there's no plan.
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.10.1";
import { billing, Fail, signed, type Person, type Store, type Stripe } from "./billing.ts";
import { cancelledMail, coachMail, keptMail, unmatchedMail } from "./mail.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
const KEY = (Deno.env.get("STRIPE_SECRET_KEY") ?? "").trim();
const PAGE = "https://between-the-lines-performance.vercel.app/billing.html";
const GMAIL = "betweenthelinesperformance@gmail.com";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const ok = <T>(r: { data: T; error: unknown }): T => { if (r.error) { console.error(r.error); throw new Error("database"); } return r.data; };

const stripe: Stripe = async (method, path, params = {}) => {
  const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString(), body = method === "POST";
  const res = await fetch(`https://api.stripe.com/v1${path}${!body && q ? `?${q}` : ""}`, {
    method, body: body ? q : undefined, signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${KEY}`, "Stripe-Version": "2025-03-31.basil", ...(body && { "Content-Type": "application/x-www-form-urlencoded" }) },
  });
  const out = await res.json().catch(() => ({}));
  // Only the kind of error is logged, because Stripe's own wording can repeat personal details.
  if (!res.ok) { console.error("stripe", res.status, method, path.split("/")[1], out.error?.type, out.error?.code); throw Object.assign(new Error("stripe"), { status: res.status }); }
  return out;
};

const store: Store = {
  async customers(userId) {
    const kids = ok(await db.from("guardian_links").select("athlete:profiles!guardian_links_athlete_id_fkey(id, full_name)").eq("guardian_id", userId).eq("status", "active")) as any[];
    const names = new Map<string, string | null>([...kids.map(({ athlete: a }) => [a.id, a.full_name || "your athlete"] as [string, string]), [userId, null]]);
    const ids = [...names.keys()];
    const [linked, plans] = await Promise.all([
      db.from("billing_customers").select("user_id, customer:stripe_customer_id").in("user_id", ids).then(ok),
      db.from("subscriptions").select("user_id, customer:provider_customer_id").eq("provider", "stripe").not("provider_customer_id", "is", null).in("user_id", ids).then(ok),
    ]) as any[][];
    return [...new Map([...linked, ...plans].map((r) => [r.customer, { customer: r.customer, athlete: names.get(r.user_id) ?? null }])).values()];
  },
  async owner(subscription, customer) {
    const s = ok(await db.from("subscriptions").select("user_id").eq("provider_subscription_id", subscription).maybeSingle());
    return s?.user_id ?? ok(await db.from("billing_customers").select("user_id").eq("stripe_customer_id", customer).maybeSingle())?.user_id ?? null;
  },
  accountById: async (id) => ok(await db.from("profiles").select("id").eq("id", id).maybeSingle())?.id ?? null,
  accountByEmail: async (email) => ok(await db.from("profiles").select("id").eq("email", email).limit(1))?.[0]?.id ?? null,
  async save(row) { ok(await db.from("subscriptions").upsert(row, { onConflict: "provider_subscription_id" })); },
};

const desk = billing(stripe, store);

async function send(to: string, mail: { subject: string; text: string; html?: string }) {
  const pass = (Deno.env.get("GMAIL_APP_PASSWORD") ?? "").replace(/\s/g, "");
  if (!pass) { console.error("email not set up"); return false; }
  try {
    const post = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: GMAIL, pass }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000 });
    await post.sendMail({ from: { name: "Between the Lines Performance", address: GMAIL }, to: { name: "", address: to }, ...mail });
    return true;
  } catch (e) { console.error("email failed:", (e as any)?.code, (e as any)?.responseCode); return false; }
}

async function whoIs(req: Request): Promise<Person> {
  const { data } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
  if (!data?.user) throw new Fail(401, "Sign in again.");
  return { id: data.user.id, email: data.user.email ?? "" };
}

async function change(what: "cancelled" | "kept", person: Person, plan: unknown) {
  const r = what === "cancelled" ? await desk.cancel(person, plan) : await desk.keep(person, plan);
  // The change is made by now, so an email that fails can't lose it.
  const words = what === "cancelled" ? cancelledMail(r.plan) : keptMail(r.plan);
  const sent = r.changed ? await Promise.all([...r.to.map((e) => send(e, words)), send(GMAIL, coachMail(what, r.plan, person.email))]) : [];
  return { plan: r.plan, emailed: r.to.filter((_, i) => sent[i]) };
}

const actions: Record<string, (p: Person, b: any) => Promise<unknown>> = {
  show: (p) => desk.show(p),
  cancel: (p, b) => change("cancelled", p, b.plan),
  keep: (p, b) => change("kept", p, b.plan),
  card: (p, b) => desk.card(p, b.plan, PAGE),
};

async function fromStripe(req: Request) {
  const body = await req.text();
  if (!KEY || !await signed(req.headers.get("stripe-signature"), body, (Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "").trim())) throw new Fail(400, "Not signed by Stripe.");
  const lost = await desk.heard(JSON.parse(body));
  if (lost) await send(GMAIL, unmatchedMail(lost.unmatched));
  return { received: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    if (req.method !== "POST") throw new Fail(405, "Not allowed.");
    if (new URL(req.url).pathname.endsWith("/stripe")) return json(await fromStripe(req));
    const person = await whoIs(req), body = await req.json().catch(() => ({}));
    const run = Object.hasOwn(actions, body?.action) ? actions[body.action] : null;
    if (!run) throw new Fail(400, "Unknown request.");
    if (!KEY) { if (body.action === "show") return json({ plans: [], payments: [] }); throw new Fail(404, "That plan isn't on this account."); }
    return json(await run(person, body));
  } catch (e) {
    if (e instanceof Fail) return json({ message: e.message }, e.status);
    console.error(e);
    return json({ message: "Something went wrong. Try again." }, 500);
  }
});
