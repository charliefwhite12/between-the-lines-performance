// The words of the billing emails. No sending in here, so it is easy to test.
import type { Plan } from "./billing.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const BRAND = "Between the Lines Performance";
const PAGE = "https://between-the-lines-performance.vercel.app/billing.html";
export const day = (sec: number) => new Date(sec * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const price = (p: Plan) => `${(p.cents / 100).toLocaleString("en-US", { style: "currency", currency: p.currency.toUpperCase() })} ${p.every}`.trim();
const whose = (p: Plan) => (p.athlete ? `${p.name} for ${p.athlete}` : p.name);

const mail = (subject: string, lines: string[]) => ({
  subject,
  text: [...lines, `Billing page: ${PAGE}`, "Questions? Just reply to this email.", BRAND].join("\n\n"),
  html: `<div style="max-width:520px;margin:0 auto;padding:24px;font:16px/1.5 Arial,sans-serif;color:#17202b">${lines.map((l) => `<p style="margin:0 0 16px">${esc(l)}</p>`).join("")}<p style="margin:0 0 16px"><a href="${PAGE}" style="color:#0b6fb8">Open your Billing page</a></p><p style="margin:0 0 16px">Questions? Just reply to this email.</p><p style="margin:0;color:#5a6675;font-size:14px">${BRAND}</p></div>`,
});

export const cancelledMail = (p: Plan) => mail("Your plan is cancelled", [
  `This confirms that ${whose(p)} is cancelled. You won't be charged again, and there's no cancellation fee.`,
  p.state === "ending" && p.date ? `You keep access through ${day(p.date)}. If you change your mind before then, open your Billing page and choose Keep my plan.` : "The plan has ended. We won't try your card again for the payment that didn't go through.",
]);

export const keptMail = (p: Plan) => mail("Your plan will keep going", [
  `You took back the cancellation of ${whose(p)}. It renews automatically at ${price(p)} until you cancel${p.date ? `, and the next charge is on ${day(p.date)}` : ""}.`,
  "You can cancel any time from your Billing page.",
]);

export const coachMail = (what: "cancelled" | "kept", p: Plan, email: string) => ({
  subject: what === "cancelled" ? `Plan cancelled: ${email}` : `Plan kept after all: ${email}`,
  text: what === "cancelled" ? `${email} cancelled ${whose(p)} (${price(p)}). ${p.state === "ending" && p.date ? `They keep access through ${day(p.date)}.` : "It had an unpaid charge, so it ended right away."} Nothing else is needed from you.`
    : `${email} took back their cancellation of ${whose(p)} (${price(p)}). It will renew as usual.`,
});

export const unmatchedMail = (email: string) => ({
  subject: `New plan isn't linked to an account: ${email}`,
  text: `Someone paid for a plan with ${email}, but no account in the app uses that email. They can't see or cancel the plan on their Billing page until one does. Add them, or change their account to that email, and it links itself the next time Stripe updates the plan. Until then, if they ask to cancel, do it in Stripe.`,
});
