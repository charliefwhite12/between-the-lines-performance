// The rules for the Billing page: who may see and cancel which plan, and what cancelling does.
// Stripe and the database are passed in, so this file is tested without either (tests/billing.test.mjs).

export type Plan = {
  id: string; name: string; athlete: string | null; cents: number; currency: string; every: string;
  // active: renews on `date`. ending: cancelled, stops on `date`. due: a payment failed. ended: over since `date`.
  state: "active" | "ending" | "due" | "ended"; trial: boolean; date: number | null;
};
export type Payment = { id: string; date: number; what: string; cents: number; currency: string; paid: boolean; url: string | null };
export type Stripe = (method: "GET" | "POST" | "DELETE", path: string, params?: Record<string, string | number>) => Promise<any>;
export type Person = { id: string; email: string };
export type Store = {
  // Every Stripe customer this person may manage: their own, and their athletes' if they're a parent.
  customers(userId: string): Promise<{ customer: string; athlete: string | null }[]>;
  // Whose account a plan belongs to, from what's already saved. Null when it isn't known yet.
  owner(subscription: string, customer: string): Promise<string | null>;
  accountById(id: string): Promise<string | null>;
  accountByEmail(email: string): Promise<string | null>;
  save(row: Record<string, unknown>): Promise<void>;
};

export class Fail extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const OVER = ["canceled", "incomplete_expired"];
const UNPAID = ["past_due", "unpaid", "incomplete", "paused"];
// Newer Stripe versions keep the period on the item instead of the plan.
const periodEnd = (s: any): number | null => s.current_period_end ?? s.items?.data?.[0]?.current_period_end ?? null;
const productOf = (s: any): string | null => { const p = s.items?.data?.[0]?.price?.product; return typeof p === "string" ? p : p?.id ?? null; };

// Stripe writes "1 × Remote coaching (at $150.00 / month)".
const plain = (t: string) => t.replace(/^1 × /, "").replace(/ \(at [^()]*\)$/, "");

export function describe(s: any, name: string, athlete: string | null): Plan {
  const items = s.items?.data ?? [], every = items[0]?.price?.recurring, n = every?.interval_count ?? 1;
  const ending = s.cancel_at_period_end || s.cancel_at;
  const state = OVER.includes(s.status) ? "ended" : UNPAID.includes(s.status) ? "due" : ending ? "ending" : "active";
  return {
    id: s.id, name, athlete, state, trial: s.status === "trialing",
    cents: items.reduce((sum: number, i: any) => sum + (i.price?.unit_amount ?? 0) * (i.quantity ?? 1), 0),
    currency: s.currency ?? "usd",
    every: !every ? "" : n === 1 ? `a ${every.interval}` : `every ${n} ${every.interval}s`,
    date: state === "ended" ? s.ended_at ?? s.canceled_at ?? null : state === "ending" ? s.cancel_at ?? periodEnd(s) : periodEnd(s),
  };
}

const STATUS: Record<string, string> = { trialing: "trialing", active: "active", past_due: "past_due", unpaid: "past_due", paused: "past_due", canceled: "canceled", incomplete: "incomplete", incomplete_expired: "expired" };
const rowFor = (s: any, userId: string) => {
  const end = periodEnd(s);
  return {
    user_id: userId, plan: String(s.metadata?.plan_code ?? s.items?.data?.[0]?.price?.id ?? "unknown").slice(0, 80), status: STATUS[s.status] ?? "expired",
    provider: "stripe", provider_customer_id: s.customer, provider_subscription_id: s.id,
    current_period_end: end ? new Date(end * 1000).toISOString() : null, cancel_at_period_end: Boolean(s.cancel_at_period_end || s.cancel_at),
  };
};

export function billing(stripe: Stripe, store: Store) {
  const names = new Map<string, Promise<string>>();
  const nameOf = (s: any) => {
    const id = productOf(s);
    if (!id) return Promise.resolve("Training plan");
    if (!names.has(id)) names.set(id, stripe("GET", `/products/${id}`).then((p) => p.name || "Training plan").catch(() => { names.delete(id); return "Training plan"; })); // a missing name must never stop a cancellation
    return names.get(id)!;
  };

  async function show(person: Person): Promise<{ plans: Plan[]; payments: Payment[] }> {
    const mine = await store.customers(person.id);
    const all = await Promise.all(mine.map(async ({ customer, athlete }) => {
      const [subs, invoices] = await Promise.all([
        stripe("GET", "/subscriptions", { customer, status: "all", limit: 50 }),
        stripe("GET", "/invoices", { customer, limit: 24 }),
      ]);
      const plans = await Promise.all(subs.data.map(async (s: any) => describe(s, await nameOf(s), athlete)));
      const payments = invoices.data.filter((i: any) => (i.status === "paid" && i.amount_paid > 0) || (i.status === "open" && i.amount_due > 0)).map((i: any): Payment => ({
        id: i.id, date: i.status_transitions?.paid_at ?? i.created, what: plain(i.lines?.data?.[0]?.description ?? i.description ?? "Payment"),
        cents: i.status === "paid" ? i.amount_paid : i.amount_due, currency: i.currency, paid: i.status === "paid", url: i.hosted_invoice_url ?? null,
      }));
      return { plans, payments };
    }));
    const order = ["due", "active", "ending", "ended"];
    return {
      plans: all.flatMap((x) => x.plans).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || (b.date ?? 0) - (a.date ?? 0)),
      payments: all.flatMap((x) => x.payments).sort((a, b) => b.date - a.date),
    };
  }

  // The plan as Stripe has it now, only if this person may manage it. Someone else's plan looks the same as one that doesn't exist.
  async function mine(person: Person, id: unknown) {
    if (typeof id === "string" && /^sub_[A-Za-z0-9]+$/.test(id)) {
      const customers = await store.customers(person.id);
      const s = customers.length ? await stripe("GET", `/subscriptions/${id}`).catch((e) => { if (e?.status === 404) return null; throw e; }) : null;
      const owner = s && customers.find((c) => c.customer === s.customer);
      if (owner) return { s, athlete: owner.athlete };
    }
    throw new Fail(404, "That plan isn't on this account.");
  }

  // Saves what Stripe says. A failure here never undoes a cancellation: Stripe's own message about it saves it again.
  async function remember(s: any) {
    try { const userId = await store.owner(s.id, s.customer); if (userId) await store.save(rowFor(s, userId)); } catch (e) { console.error("plan not saved", s.id, e); }
  }
  // Everyone who should hear about a change: whoever pays, and whoever tapped the button.
  async function tell(s: any, person: Person) {
    const payer = await stripe("GET", `/customers/${s.customer}`).catch(() => null);
    return [...new Set([payer?.email, person.email].filter(Boolean).map((e: string) => e.toLowerCase()))];
  }

  return {
    show,

    // Stops every future charge. A paid-up plan runs to the end of what was paid for. A plan with a failed payment
    // ends now, because waiting would let Stripe keep trying the card.
    async cancel(person: Person, id: unknown) {
      const { s, athlete } = await mine(person, id), before = describe(s, await nameOf(s), athlete);
      if (before.state === "ended" || before.state === "ending") return { plan: before, changed: false, to: [] };
      const after = before.state === "due" ? await stripe("DELETE", `/subscriptions/${s.id}`) : await stripe("POST", `/subscriptions/${s.id}`, { cancel_at_period_end: "true" });
      await remember(after);
      return { plan: describe(after, before.name, athlete), changed: true, to: await tell(after, person) };
    },

    // Takes back a cancellation before the plan has ended.
    async keep(person: Person, id: unknown) {
      const { s, athlete } = await mine(person, id), before = describe(s, await nameOf(s), athlete);
      if (before.state === "ended") throw new Fail(409, "This plan has already ended. Message Charlie to start again.");
      if (before.state !== "ending") return { plan: before, changed: false, to: [] };
      const after = await stripe("POST", `/subscriptions/${s.id}`, s.cancel_at_period_end ? { cancel_at_period_end: "false" } : { cancel_at: "" });
      await remember(after);
      return { plan: describe(after, before.name, athlete), changed: true, to: await tell(after, person) };
    },

    // A link to Stripe's own page for changing the card. Card details never reach this site.
    async card(person: Person, id: unknown, back: string) {
      const { s } = await mine(person, id);
      const list = await stripe("GET", "/billing_portal/configurations", { active: "true", limit: 100 });
      const config = list.data.find((c: any) => c.metadata?.use === "billing-page") ?? await stripe("POST", "/billing_portal/configurations", {
        "features[payment_method_update][enabled]": "true", "features[invoice_history][enabled]": "true", "metadata[use]": "billing-page",
      });
      const session = await stripe("POST", "/billing_portal/sessions", {
        customer: s.customer, configuration: config.id, return_url: back, "flow_data[type]": "payment_method_update",
        "flow_data[after_completion][type]": "redirect", "flow_data[after_completion][redirect][return_url]": back,
      });
      return { url: session.url as string };
    },

    // A message from Stripe. The plan is read again from Stripe, so late, repeated or out-of-order messages can't do harm.
    // Returns the payer's email when a new plan can't be matched to an account, so Charlie can be told.
    async heard(event: any): Promise<{ unmatched: string } | null> {
      const o = event?.data?.object ?? {}, bought = event?.type === "checkout.session.completed";
      const id = bought ? o.subscription : String(event?.type).startsWith("customer.subscription.") ? o.id : null;
      if (typeof id !== "string") return null;
      const s = await stripe("GET", `/subscriptions/${id}`);
      let userId = await store.owner(s.id, s.customer), payer: any = null;
      for (const known of [s.metadata?.user_id, bought ? o.client_reference_id : null]) if (!userId && UUID.test(known ?? "")) userId = await store.accountById(known);
      if (!userId) { payer = await stripe("GET", `/customers/${s.customer}`); if (payer.email) userId = await store.accountByEmail(payer.email.toLowerCase()); }
      if (userId) { await store.save(rowFor(s, userId)); return null; }
      console.error("plan without an account", s.id);
      return bought ? { unmatched: payer?.email ?? "no email" } : null;
    },
  };
}

// Stripe signs each message: "t=<time>,v1=<signature>", over "<time>.<body>".
export async function signed(header: string | null, body: string, secret: string, now = Date.now() / 1000) {
  const parts = (header ?? "").split(",").map((p) => p.trim().split("=", 2)), t = parts.find(([k]) => k === "t")?.[1] ?? "";
  if (!secret || !/^\d+$/.test(t) || Math.abs(now - Number(t)) > 300) return false;
  const text = new TextEncoder(), key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  for (const [k, v] of parts) {
    if (k !== "v1" || !/^[0-9a-f]{64}$/.test(v ?? "")) continue;
    const sig = Uint8Array.from(v.match(/../g)!, (x) => parseInt(x, 16));
    if (await crypto.subtle.verify("HMAC", key, sig, text.encode(`${t}.${body}`))) return true;
  }
  return false;
}
