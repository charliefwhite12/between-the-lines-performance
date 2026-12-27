// The words of the consent form emails. No sending in here, so it is easy to test.
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// The name comes from a public form, so only a plain first name is ever put in an email to someone else.
export const firstName = (s: unknown) => (typeof s === "string" ? s.trim().split(/\s+/)[0].match(/^[\p{L}'’-]{1,30}$/u)?.[0] ?? "" : "");

const BRAND = "Between the Lines Performance";
const p = (s: string) => `<p style="margin:0 0 16px">${esc(s)}</p>`;
const wrap = (html: string) => `<div style="max-width:520px;margin:0 auto;padding:24px;font:16px/1.5 Arial,sans-serif;color:#17202b">${html}<p style="margin:0;color:#5a6675;font-size:14px">${BRAND}</p></div>`;

export function formMail({ name, url }: { name: unknown; url: string }) {
  const first = firstName(name), hi = first ? `Hi ${first},` : "Hi,", button = "Fill out the form";
  const lines = [
    "Thanks for your interest in training with Between the Lines. Charlie will reply to your message by email.",
    "Before an athlete gets access to the training app, we need a signed consent and liability form. It takes about 5 minutes. If the athlete is under 18, a parent or legal guardian has to sign too.",
    "Once the form is submitted, the account is created and we email a link to log in.",
  ];
  const end = ["The link is just for you and lasts 30 days.", "Writing for a club? You can skip this. Each athlete gets their own form.", "Didn't contact us? You can ignore this email. Questions? Just reply."];
  return {
    subject: "Your Between the Lines consent form",
    text: [hi, ...lines, `${button}: ${url}`, ...end, BRAND].join("\n\n"),
    html: wrap(`${p(hi)}${lines.map(p).join("")}<p style="margin:24px 0"><a href="${esc(url)}" style="display:inline-block;padding:13px 24px;border-radius:8px;background:#0b6fb8;color:#ffffff;font-weight:bold;text-decoration:none">${button}</a></p>${end.map(p).join("")}`),
  };
}

export type Signed = { athlete_name: string; athlete_email: string; date_of_birth: string; signer_name: string; signer_email: string; relationship: string; minor: boolean; signed_on: string; title: string; version: number; body: string; invited: boolean };
// made: the account was created, and whether each login email went out. exists: they already had one. invited: they already have a setup link.
export type Account = { state: "made" | "exists" | "invited" | "failed"; athlete?: boolean; parent?: boolean };
const signature = (s: Signed) => `Signed by ${s.minor ? `${s.athlete_name} and ${s.signer_name}, ${s.relationship === "guardian" ? "legal guardian" : "parent"},` : s.signer_name} on ${s.signed_on}.`;

// The login emails. Names come from a public form, so only plain first names are used.
const LOGIN = "https://between-the-lines-performance.vercel.app/login.html";
function linkMail(subject: string, hi: string, lines: string[], button: string, url: string) {
  const end = ["The link works once and lasts 14 days. Please don't forward it.", `After that, sign in any time at ${LOGIN}`, "Didn't expect this? You can ignore it. Questions? Just reply."];
  return {
    subject,
    text: [hi, ...lines, `${button}: ${url}`, ...end, BRAND].join("\n\n"),
    html: wrap(`${p(hi)}${lines.map(p).join("")}<p style="margin:24px 0"><a href="${esc(url)}" style="display:inline-block;padding:13px 24px;border-radius:8px;background:#0b6fb8;color:#ffffff;font-weight:bold;text-decoration:none">${button}</a></p>${end.map(p).join("")}`),
  };
}
export function loginMail(s: Signed, url: string) {
  const first = firstName(s.athlete_name);
  return linkMail("Your Between the Lines login", first ? `Hi ${first},` : "Hi,", ["Your consent form is in, and your training account is ready.", `You'll log in with ${s.athlete_email}. Choose a password to get started.`], "Choose my password", url);
}
export function parentMail(s: Signed, url: string) {
  const first = firstName(s.signer_name), kid = firstName(s.athlete_name) || "your athlete";
  return linkMail("Your Between the Lines parent login", first ? `Hi ${first},` : "Hi,", [`The consent form is in, and the training account for ${kid} is ready. We emailed ${kid} a link to log in.`, `You get your own login to see ${kid}'s training. You'll use ${s.signer_email}.`], "Set up my login", url);
}

// The signer's own copy, with the full wording they agreed to.
export function copyMail(s: Signed) {
  const intro = "Here's a copy of the form you signed. Keep it for your records.";
  const body = s.body.split("\n").filter((l) => l.trim()).map((l) => (l.startsWith("## ") ? `<h2 style="margin:24px 0 8px;font-size:18px">${esc(l.slice(3))}</h2>` : l.startsWith("- ") ? `<p style="margin:0 0 6px 16px">&#8226; ${esc(l.slice(2))}</p>` : p(l))).join("");
  return {
    subject: `Your signed copy: ${s.title}`,
    text: [intro, signature(s), `${s.title}, version ${s.version}`, s.body.replace(/^## /gm, ""), BRAND].join("\n\n"),
    html: wrap(`${p(intro)}${p(signature(s))}<h1 style="margin:24px 0 8px;font-size:22px">${esc(s.title)}</h1>${body}`),
  };
}

export function coachMail(s: Signed, account: Account) {
  const missed = account.athlete === false || account.parent === false;
  const next = {
    made: `Their account is ready${missed ? ", but a login email didn't go out. Open them under Athletes in the app to send a new link." : `, and we emailed ${s.minor ? "them both links" : "them a link"} to log in. They have no program yet.`}`,
    exists: "They already have an account with that email, so nothing else changed.",
    invited: "They can now finish setting up their account with the link you already sent.",
    failed: "Their account couldn't be created. Open Athletes in the app, find them under Consent forms, and tap Give access.",
  }[account.state];
  const text = [`${s.athlete_name}'s consent form is signed.`, signature(s), `Athlete's email: ${s.athlete_email}${s.minor ? `\nParent's email: ${s.signer_email}` : ""}`, next, LOGIN].join("\n\n");
  return { subject: `Consent form signed: ${s.athlete_name}`, text };
}
