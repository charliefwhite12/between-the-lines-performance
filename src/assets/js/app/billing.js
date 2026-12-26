// The Billing page: what someone pays for, when the next charge is, and a cancel button that works without talking to anyone.
// Parents see their athletes' plans here too. The rules live in the billing service (supabase/functions/billing).
import { sb, h, act, toast, empty } from "./lib.js?v=4";

const root = document.getElementById("app");
const EMAIL = "betweenthelinesperformance@gmail.com";
root.classList.add("bill");
const leave = () => location.replace("login.html?next=billing");
document.getElementById("sign-out").addEventListener("click", async () => { await sb.auth.signOut({ scope: "local" }); location.replace("login.html"); });

async function billing(action, body) {
  const { data, error } = await sb.functions.invoke("billing", { body: { action, ...body } });
  if (!error) return data;
  if (error.context?.status === 401) leave();
  const said = await error.context?.json?.().catch(() => null);
  throw new Error(said?.message ?? "Can't reach the server. Check your connection and try again.");
}

const day = (sec) => new Date(sec * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }).replace(/ /g, "\u00a0");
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

function planCard(p) {
  // Shows the plan as it really is afterwards, also when a change failed halfway.
  const change = (action) => async () => {
    try {
      const r = await billing(action, { plan: p.id });
      toast(action === "keep" ? "Your plan will keep going." : r.emailed.length ? "Plan cancelled. We emailed you a confirmation." : "Plan cancelled.");
    } finally { await load().catch(() => {}); }
  };
  const cancel = h("button", { type: "button", class: "btn danger", onclick: act(async () => { if (await sure(p)) await change("cancel")(); }) }, "Cancel plan");
  const card = h("button", { type: "button", class: `btn${p.state === "due" ? "" : " secondary"}`, onclick: act(async () => { location.assign((await billing("card", { plan: p.id })).url); }) }, "Update card");
  const keep = h("button", { type: "button", class: "btn secondary", onclick: act(change("keep")) }, "Keep my plan");
  const buttons = { active: [card, cancel], due: [card, cancel], ending: [keep], ended: [] }[p.state];
  return h("section", { class: `card plan-card${p.state === "ended" ? " over" : ""}`, "aria-label": p.name },
    h("div", {}, p.athlete ? h("small", {}, `For ${p.athlete}`) : null, h("h2", {}, p.name), h("p", { class: "price" }, `${money(p.cents, p.currency)} ${p.every}`)),
    h("p", { class: `next${p.state === "due" ? " due" : ""}` }, whatsNext(p)),
    buttons.length ? h("div", { class: "actions" }, buttons) : null);
}

const payment = (p) => h("li", {},
  h("strong", {}, p.what), h("b", {}, money(p.cents, p.currency)),
  h("small", {}, p.paid ? day(p.date) : `${day(p.date)}, not paid yet`), p.url ? h("a", { href: p.url, target: "_blank", rel: "noopener" }, p.paid ? "View receipt" : "Pay now") : h("span"));

const help = () => h("section", { class: "help" }, h("h3", {}, "Other ways to cancel"),
  h("p", {}, "Reply to any receipt, or email ", h("a", { href: `mailto:${EMAIL}?subject=Cancel%20my%20plan` }, EMAIL), ". No phone call is needed."),
  h("p", {}, "See the ", h("a", { href: "policies.html" }, "refund and cancellation rules"), "."));

async function load() {
  const { plans, payments } = await billing("show");
  root.replaceChildren(h("div", { class: "co-body" }, h("h1", {}, "Billing"),
    plans.length ? h("div", {}, plans.map(planCard)) : h("section", { class: "card plan-card" }, h("div", {}, h("h2", {}, "No plan on this account")), h("p", { class: "next" }, "You aren't being charged for anything here. When you start a monthly plan, you can see it and cancel it on this page.")),
    payments.length ? h("section", {}, h("h3", {}, "Payments"), h("ul", { class: "pays" }, payments.map(payment))) : null,
    help()));
}

const start = async () => {
  try { await load(); }
  catch (e) { root.replaceChildren(h("div", { class: "co-body" }, h("h1", {}, "Billing"), empty(e.message), h("button", { class: "btn", type: "button", onclick: act(start) }, "Try again"), help())); }
};
const { data } = await sb.auth.getSession();
if (!data.session) leave();
else { document.getElementById("who").textContent = data.session.user.email; await start(); }
