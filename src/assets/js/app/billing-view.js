// What someone pays for, when the next charge is, and a cancel button that works without talking to anyone.
// Shown on the Billing page and in the athlete app's Profile. Parents see their athletes' plans here too.
// The rules live in the billing service (supabase/functions/billing).
import { sb, h, act, toast, empty } from "./lib.js?v=4";

const EMAIL = "betweenthelinesperformance@gmail.com";

async function billing(action, body) {
  const { data, error } = await sb.functions.invoke("billing", { body: { action, ...body } });
  if (!error) return data;
  if (error.context?.status === 401) location.replace("login.html?next=billing");
  const said = await error.context?.json?.().catch(() => null);
  throw new Error(said?.message ?? "Can't reach the server. Check your connection and try again.");
}

const day = (sec, month = "long") => new Date(sec * 1000).toLocaleDateString("en-US", { month, day: "numeric", year: "numeric" }).replace(/ /g, "\u00a0");
const money = (cents, currency) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: cents % 100 ? 2 : 0 });

function whatsNext(p) {
  if (p.state === "due") return "Your last payment didn't go through. Update your card to keep training, or cancel and we won't try it again.";
  if (p.state === "ending") return `Cancelled. You keep access through ${day(p.date)}, and you won't be charged again.`;
  if (p.state === "ended") return p.date ? `Ended ${day(p.date)}. No more charges.` : "Ended. No more charges.";
  const when = p.date ? ` on ${day(p.date)}` : "";
  return p.trial ? `Your free trial ends${when}. Then you're charged automatically until you cancel.` : `Renews automatically${when}. Cancel any time before then and you won't be charged again.`;
}

// One question, one tap. No reasons asked and nothing offered instead.
const sure = (p) => new Promise((done) => {
  let yes = false;
  const text = p.state === "due" ? "Your plan ends today, and we won't try your card again. There's no fee."
    : `You keep access${p.date ? ` through ${day(p.date)}` : " until the end of the time you paid for"}. After that, no more charges. There's no fee.`;
  const box = h("dialog", { class: "ask", "aria-label": "Cancel this plan?", onclose: () => { box.remove(); done(yes); } }, h("h3", {}, "Cancel this plan?"), h("p", {}, text),
    h("div", { class: "ask-btns" }, h("button", { type: "button", class: "btn small danger", onclick: () => { yes = true; box.close(); } }, "Yes, cancel plan"), h("button", { type: "button", class: "link", onclick: () => box.close() }, "Go back")));
  document.body.append(box);
  box.showModal();
});

function planCard(p, load, compact) {
  // Shows the plan as it really is afterwards, also when a change failed halfway.
  const change = (action) => async () => {
    try {
      const r = await billing(action, { plan: p.id });
      toast(action === "keep" ? "Your plan will keep going." : r.emailed.length ? "Plan cancelled. Check your email." : "Plan cancelled.");
    } finally { await load().catch(() => {}); }
  };
  const cancel = h("button", { type: "button", class: "btn danger", onclick: act(async () => { if (await sure(p)) await change("cancel")(); }) }, "Cancel plan");
  const card = h("button", { type: "button", class: `btn${p.state === "due" ? "" : " secondary"}`, onclick: act(async () => { location.assign((await billing("card", { plan: p.id })).url); }) }, "Update card");
  const keep = h("button", { type: "button", class: "btn secondary", onclick: act(change("keep")) }, "Keep my plan");
  const buttons = { active: [card, cancel], due: [card, cancel], ending: [keep], ended: [] }[p.state];
  if (compact) return h("section", { class: "plan-line", "aria-label": p.name },
    h("div", { class: "plan-top" }, h("h3", {}, p.name), h("b", {}, `${money(p.cents, p.currency)} ${p.every}`)),
    p.athlete ? h("p", {}, `For ${p.athlete}`) : null,
    h("p", { class: p.state === "due" ? "due" : null }, p.state === "active" && !p.trial && p.date ? [h("span", {}, `Renews ${day(p.date)}.`), " ", h("span", {}, "Cancel any time before then.")] : whatsNext(p)),
    buttons.length ? h("div", { class: "actions" }, buttons) : null);
  return h("section", { class: `card plan-card${p.state === "ended" ? " over" : ""}`, "aria-label": p.name },
    h("div", {}, p.athlete ? h("small", {}, `For ${p.athlete}`) : null, h("h2", {}, p.name), h("p", { class: "cost" }, `${money(p.cents, p.currency)} ${p.every}`)),
    h("div", { class: `next${p.state === "due" ? " due" : ""}` }, whatsNext(p)),
    buttons.length ? h("div", { class: "actions" }, buttons) : null);
}

const payment = (p) => h("li", {},
  h("strong", {}, p.what), h("b", {}, money(p.cents, p.currency)),
  h("small", {}, p.paid ? day(p.date) : `${day(p.date)}, not paid yet`), p.url ? h("a", { href: p.url, target: "_blank", rel: "noopener" }, p.paid ? "View receipt" : "Pay now") : h("span"));

// Inside Profile: one line a payment, the newest three first and the rest behind a button.
function paymentLines(all) {
  const names = new Set(all.map((p) => p.what)).size > 1, list = h("ul", { class: "pay-lines" });
  const row = (p) => h("li", {}, h("span", {}, day(p.date, "short"), names ? h("small", {}, p.what) : null, p.paid ? null : h("small", {}, "Not paid yet")), h("b", {}, money(p.cents, p.currency)), p.url ? h("a", { href: p.url, target: "_blank", rel: "noopener" }, p.paid ? "Receipt" : "Pay now") : h("span"));
  const more = all.length > 3 ? h("button", { type: "button", class: "ax-act", onclick: () => { list.replaceChildren(...all.map(row)); more.remove(); } }, "All payments") : null;
  list.replaceChildren(...all.slice(0, 3).map(row));
  return h("section", {}, h("h3", {}, "Payments"), list, more);
}
const rules = () => h("a", { class: "rules", href: "policies.html" }, "Refund and cancellation rules");

const help = () => h("section", { class: "help" }, h("h3", {}, "Other ways to cancel"),
  h("p", {}, "Reply to any receipt, or email ", h("a", { href: `mailto:${EMAIL}?subject=Cancel%20my%20plan` }, EMAIL), ". No phone call is needed."),
  h("p", {}, "See the ", h("a", { href: "policies.html" }, "refund and cancellation rules"), "."));

// Fills `root` with the plans, the payments and the other ways to cancel. `title` is the page heading; without one it is the short version inside Profile.
export async function showBilling(root, title = null) {
  const page = (...kids) => root.replaceChildren(h("div", { class: "co-body" }, title ? h("h1", {}, title) : null, ...kids));
  const load = async () => {
    const { plans, payments } = await billing("show");
    if (!title) return page(plans.length ? plans.map((p) => planCard(p, load, true)) : h("p", {}, "No plan on this account. You aren't being charged for anything here."), payments.length ? paymentLines(payments) : null, rules());
    page(plans.length ? h("div", {}, plans.map((p) => planCard(p, load))) : h("section", { class: "card plan-card" }, h("div", {}, h("h2", {}, "No plan on this account")), h("div", { class: "next" }, "You aren't being charged for anything here. When you start a monthly plan, you can see it and cancel it here.")),
      payments.length ? h("section", {}, h("h3", {}, "Payments"), h("ul", { class: "pays" }, payments.map(payment))) : null,
      help());
  };
  const start = async () => {
    try { await load(); }
    catch (e) { page(empty(e.message), h("button", { class: "btn", type: "button", onclick: act(start) }, "Try again"), title ? help() : rules()); }
  };
  await start();
}
