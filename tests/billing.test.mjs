// Checks the billing rules against a pretend Stripe. Run with: node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { billing, signed } from "../supabase/functions/billing/billing.ts";
import { cancelledMail, coachMail, keptMail } from "../supabase/functions/billing/mail.ts";

const END = 1800000000, ME = { id: "11111111-1111-1111-1111-111111111111", email: "me@example.com" };
const sub = (id, more = {}) => ({ id, customer: "cus_me", status: "active", currency: "usd", cancel_at_period_end: false, cancel_at: null, metadata: {},
  items: { data: [{ quantity: 1, current_period_end: END, price: { id: "price_1", unit_amount: 15000, product: "prod_1", recurring: { interval: "month", interval_count: 1 } } }] }, ...more });

function setup(subs, { customers = [{ customer: "cus_me", athlete: null }], owner = ME.id, byEmail = null, down = [] } = {}) {
  const calls = [], saved = [], all = new Map(subs.map((s) => [s.id, s]));
  const stripe = async (method, path, params = {}) => {
    calls.push(`${method} ${path}`);
    if (down.some((d) => path.startsWith(d))) throw Object.assign(new Error("stripe"), { status: 500 });
    const id = path.split("/")[2];
    if (path === "/subscriptions") return { data: [...all.values()].filter((s) => s.customer === params.customer) };
    if (path === "/invoices") return { data: [
      { id: "in_1", status: "paid", amount_paid: 15000, currency: "usd", created: 10, status_transitions: { paid_at: 20 }, hosted_invoice_url: "https://invoice.stripe.com/i/1", lines: { data: [{ description: "1 × Remote coaching (at $150.00 / month)" }] } },
      { id: "in_2", status: "paid", amount_paid: 0, currency: "usd", created: 11 }, { id: "in_3", status: "void", amount_due: 15000, currency: "usd", created: 12 }, { id: "in_4", status: "open", amount_due: 15000, currency: "usd", created: 30 }] };
    if (path.startsWith("/products/")) return { name: "Remote coaching" };
    if (path.startsWith("/customers/")) return { email: "Payer@example.com" };
    if (path === "/billing_portal/configurations") return method === "GET" ? { data: [] } : { id: "bpc_1" };
    if (path === "/billing_portal/sessions") return { url: `https://billing.stripe.com/${params.customer}/${params.configuration}` };
    if (!all.has(id)) throw Object.assign(new Error("stripe"), { status: 404 });
    if (method === "DELETE") all.set(id, { ...all.get(id), status: "canceled", ended_at: 5 });
    if (method === "POST") {
      const next = { ...all.get(id) };
      if ("cancel_at_period_end" in params) { next.cancel_at_period_end = params.cancel_at_period_end === "true"; next.cancel_at = next.cancel_at_period_end ? END : null; }
      if ("cancel_at" in params) next.cancel_at = params.cancel_at || null;
      all.set(id, next);
    }
    return all.get(id);
  };
  const store = { customers: async () => customers, owner: async () => owner, accountById: async (id) => (id === ME.id ? id : null), accountByEmail: async (e) => (e === byEmail ? ME.id : null), save: async (r) => { saved.push(r); } };
  return { desk: billing(stripe, store), calls, saved, all };
}
const wrote = (calls) => calls.filter((c) => !c.startsWith("GET"));

test("shows the plan, its price and real payments only", async () => {
  const { plans, payments } = await setup([sub("sub_1")]).desk.show(ME);
  assert.deepEqual(plans, [{ id: "sub_1", name: "Remote coaching", athlete: null, state: "active", trial: false, cents: 15000, currency: "usd", every: "a month", date: END }]);
  assert.deepEqual(payments.map((p) => [p.id, p.paid]), [["in_4", false], ["in_1", true]]);
  assert.equal(payments[1].what, "Remote coaching");
});
test("no Stripe customer means nothing is asked of Stripe", async () => {
  const t = setup([sub("sub_1")], { customers: [] });
  assert.deepEqual(await t.desk.show(ME), { plans: [], payments: [] });
  assert.equal(t.calls.length, 0);
});
test("cancelling a paid-up plan keeps access to the end of the period", async () => {
  const t = setup([sub("sub_1")]), r = await t.desk.cancel(ME, "sub_1");
  assert.equal(r.plan.state, "ending"); assert.equal(r.plan.date, END);
  assert.deepEqual(wrote(t.calls), ["POST /subscriptions/sub_1"]);
  assert.deepEqual(r.to, ["payer@example.com", "me@example.com"]);
  assert.equal(t.saved[0].cancel_at_period_end, true); assert.equal(t.saved[0].status, "active");
});
test("cancelling twice changes nothing and sends nothing", async () => {
  const t = setup([sub("sub_1")]); await t.desk.cancel(ME, "sub_1");
  const r = await t.desk.cancel(ME, "sub_1");
  assert.equal(r.changed, false); assert.deepEqual(r.to, []); assert.equal(wrote(t.calls).length, 1);
});
for (const status of ["past_due", "unpaid", "incomplete"]) test(`a ${status} plan ends right away, so the card isn't tried again`, async () => {
  const t = setup([sub("sub_1", { status })]), r = await t.desk.cancel(ME, "sub_1");
  assert.equal(r.plan.state, "ended"); assert.deepEqual(wrote(t.calls), ["DELETE /subscriptions/sub_1"]);
});
test("someone else's plan, a made-up plan and a strange id are all refused alike", async () => {
  const t = setup([sub("sub_other", { customer: "cus_other" })]);
  for (const id of ["sub_other", "sub_none", "../customers/cus_me", null]) for (const what of ["cancel", "keep", "card"]) await assert.rejects(t.desk[what](ME, id, "https://x"), { status: 404 });
  assert.equal(wrote(t.calls).length, 0);
});
test("a parent can cancel their athlete's plan", async () => {
  const r = await setup([sub("sub_1", { customer: "cus_kid" })], { customers: [{ customer: "cus_kid", athlete: "Sam" }] }).desk.cancel(ME, "sub_1");
  assert.equal(r.plan.athlete, "Sam");
});
test("a missing name, a failed save or a missing payer never stops a cancellation", async () => {
  const t = setup([sub("sub_1")], { down: ["/products", "/customers"] });
  assert.equal((await t.desk.cancel(ME, "sub_1")).plan.state, "ending");
});
test("when Stripe refuses, it isn't reported as cancelled", async () => {
  await assert.rejects(setup([sub("sub_1")], { down: ["/subscriptions/"] }).desk.cancel(ME, "sub_1"));
});
test("a cancellation can be taken back until the plan ends", async () => {
  const t = setup([sub("sub_1", { cancel_at_period_end: true, cancel_at: END }), sub("sub_2", { cancel_at: END }), sub("sub_3", { status: "canceled" })]);
  assert.equal((await t.desk.keep(ME, "sub_1")).plan.state, "active");
  assert.equal((await t.desk.keep(ME, "sub_2")).plan.state, "active");
  await assert.rejects(t.desk.keep(ME, "sub_3"), { status: 409 });
});
test("changing the card opens Stripe's page for that plan's payer", async () => {
  assert.equal((await setup([sub("sub_1")]).desk.card(ME, "sub_1", "https://x")).url, "https://billing.stripe.com/cus_me/bpc_1");
});
test("Stripe's messages save the plan as it is now, matched by account, link or email", async () => {
  const t = setup([sub("sub_1", { status: "canceled" })]);
  await t.desk.heard({ type: "customer.subscription.updated", data: { object: { id: "sub_1", status: "active" } } });
  assert.equal(t.saved[0].status, "canceled");
  const bought = (more) => ({ type: "checkout.session.completed", data: { object: { subscription: "sub_1", ...more } } });
  const link = setup([sub("sub_1")], { owner: null }); assert.equal(await link.desk.heard(bought({ client_reference_id: ME.id })), null); assert.equal(link.saved[0].user_id, ME.id);
  const mail = setup([sub("sub_1")], { owner: null, byEmail: "payer@example.com" }); assert.equal(await mail.desk.heard(bought()), null); assert.equal(mail.saved.length, 1);
  const lost = setup([sub("sub_1")], { owner: null }); assert.deepEqual(await lost.desk.heard(bought()), { unmatched: "Payer@example.com" }); assert.equal(lost.saved.length, 0);
  assert.equal(await lost.desk.heard({ type: "invoice.paid", data: { object: { id: "in_1" } } }), null);
});
test("only messages Stripe signed recently are read", async () => {
  const body = '{"id":"evt_1"}', sig = (t, secret = "whsec_test") => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
  assert.equal(await signed(sig(1000), body, "whsec_test", 1100), true);
  for (const [head, text, secret, now] of [[sig(1000), body, "whsec_test", 2000], [sig(1000), `${body} `, "whsec_test", 1000], [sig(1000, "other"), body, "whsec_test", 1000], [null, body, "whsec_test", 1000], [sig(1000, ""), body, "", 1000]]) assert.equal(await signed(head, text, secret, now), false);
});
test("emails say what happens next", async () => {
  const p = (await setup([sub("sub_1")]).desk.cancel(ME, "sub_1")).plan;
  assert.match(cancelledMail(p).text, /won't be charged again.*\n\nYou keep access through January 15, 2027/s);
  assert.match(keptMail({ ...p, state: "active" }).text, /\$150\.00 a month until you cancel, and the next charge is on January 15, 2027/);
  assert.match(coachMail("cancelled", { ...p, state: "ended" }, "me@example.com").text, /ended right away/);
  assert.doesNotMatch(cancelledMail({ ...p, name: "<b>" }).html, /<b>/);
});
