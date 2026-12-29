// The words and the look of the onboarding emails. No sending in here, so it is easy to test and preview.
const SITE = "https://between-the-lines-performance.vercel.app";
export const LOGIN = `${SITE}/login.html`;
const COMPANY = "Between The Lines Performance LLC";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Keeps the last two words of a line together, so no line ends with one word on its own.
const tidy = (s: string) => esc(s).replace(/ (\S{1,7})$/, "&nbsp;$1");
// The name comes from a public form, so only a plain first name is ever put in an email to someone else.
export const firstName = (s: unknown) => (typeof s === "string" ? s.trim().split(/\s+/)[0].match(/^[\p{L}'’-]{1,30}$/u)?.[0] ?? "" : "");
const hello = (name: unknown) => { const first = firstName(name); return first ? `Hi ${first},` : "Hi,"; };

export type Mail = { subject: string; text: string; html: string };
type Parts = { subject: string; peek: string; title: string; lines: string[]; steps?: string[]; facts?: [string, string][]; button?: [string, string]; notes?: string[] };

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const p = (s: string) => `<p style="margin:0 0 16px">${tidy(s)}</p>`;

// One layout for every email: logo, headline, a few lines, one button. Tables and inline styles, because mail apps drop everything else.
function build({ subject, peek, title, lines, steps = [], facts = [], button, notes = [] }: Parts): Mail {
  const row = (html: string, pad: string) => `<tr><td style="padding:${pad};${FONT};font-size:16px;line-height:1.6;color:#1b2b36">${html}</td></tr>`;
  const step = (s: string, n: number) => `<tr><td width="32" valign="top" style="padding:0 0 12px;${FONT};font-size:16px;line-height:1.6;font-weight:700;color:#0b6fa4">${n + 1}</td><td valign="top" style="padding:0 0 12px;${FONT};font-size:16px;line-height:1.6;color:#1b2b36">${tidy(s)}</td></tr>`;
  const fact = ([k, v]: [string, string]) => `<tr><td valign="top" style="padding:0 0 12px;${FONT};font-size:16px;line-height:1.5;color:#1b2b36"><span style="font-size:14px;color:#526874">${esc(k)}</span><br><strong style="word-break:break-word">${esc(v)}</strong></td></tr>`;
  const table = (rows: string[]) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 8px">${rows.join("")}</table>`;
  const cta = button ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 28px"><tr><td bgcolor="#0b6fa4" style="border-radius:10px"><a href="${esc(button[1])}" style="display:inline-block;padding:15px 30px;${FONT};font-size:16px;line-height:1.2;font-weight:700;color:#ffffff;text-decoration:none;white-space:nowrap">${esc(button[0])}</a></td></tr></table>` : "";
  return {
    subject,
    text: [...lines, ...steps.map((s, n) => `${n + 1}. ${s}`), ...(facts.length ? [facts.map(([k, v]) => `${k}: ${v}`).join("\n")] : []), ...(button ? [`${button[0]}: ${button[1]}`] : []), ...notes, COMPANY].join("\n\n"),
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title></head>`
      + `<body style="margin:0;padding:0;background:#eef4f7"><div style="display:none;max-height:0;overflow:hidden">${esc(peek)}</div>`
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef4f7"><tr><td align="center" style="padding:32px 16px">`
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:560px;border-radius:16px;background:#ffffff">`
      + row(`<img src="${SITE}/assets/img/email/email-logo.png" width="56" height="56" alt="BTL" style="display:block;border:0;border-radius:12px">`, "36px 32px 0")
      + row(`<h1 style="margin:0;${FONT};font-size:26px;line-height:1.25;font-weight:700;color:#07161e">${tidy(title)}</h1>`, "24px 32px 16px")
      + row(`${lines.map(p).join("")}${steps.length ? table(steps.map(step)) : ""}${facts.length ? table(facts.map(fact)) : ""}${cta}`, `0 32px ${notes.length ? "4px" : "20px"}`)
      + (notes.length ? `<tr><td style="padding:0 32px 24px;${FONT};font-size:14px;line-height:1.6;color:#526874">${notes.map((s) => `<p style="margin:0 0 8px">${tidy(s)}</p>`).join("")}</td></tr>` : "")
      + `</table><p style="margin:20px 0 0;${FONT};font-size:14px;line-height:1.6;color:#526874">${COMPANY}</p></td></tr></table></body></html>`,
  };
}

// 1. The invite, with the paperwork. athlete: who Charlie added. Left out when someone wrote in from the contact page.
// parent: it's going to the parent of an athlete under 18. member: the athlete already has an account.
export function inviteMail({ name, url, athlete, parent, member, attached }: { name: unknown; url: string; athlete?: string | null; parent?: boolean; member?: boolean; attached: boolean }): Mail {
  const kid = firstName(athlete) || "your athlete", who = parent ? `${kid} gets` : athlete ? "You get" : "The athlete gets";
  return build({
    subject: "Your Between the Lines paperwork",
    peek: member ? "Read it and sign online." : "Read it, sign online, then create a password.",
    title: member ? "Your paperwork" : parent ? `Let's get ${kid} started` : "Let's get you started",
    lines: [
      hello(name),
      member ? `Charlie needs a signed form on file for ${parent ? kid : "you"}.` : athlete ? `Charlie is setting up training for ${parent ? kid : "you"}. The paperwork comes first.` : "Thanks for your interest in training with us. Charlie will reply to your message soon. The paperwork comes first.",
    ],
    steps: [
      `Read the paperwork${attached ? " attached to this email" : ""}, then sign the consent form online. It takes about 5 minutes.`,
      "We email you a signed copy to keep.",
      member ? "" : `${who} an email with a link to create a password.`,
    ].filter(Boolean),
    button: ["Read and sign", url],
    notes: [
      parent ? `${kid} is under 18, so you both sign. Fill it out together.` : athlete ? "" : "If the athlete is under 18, a parent or legal guardian signs too.",
      "This link is only for you and lasts 30 days.",
      athlete ? "Questions? Just reply to this email." : "Writing for a club? You can skip this. Each athlete gets their own. Didn't contact us? You can ignore this email.",
    ].filter(Boolean),
  });
}

export type Signed = { id: string; email: string; invite_id: string | null; athlete_id: string | null; athlete_name: string; athlete_email: string; athlete_signature: string; date_of_birth: string; signer_name: string; signer_email: string; signer_relationship: string; emergency_name: string; emergency_phone: string; signed_at: string; document_version: number; title: string; body: string };
export const isMinorForm = (s: Signed) => s.signer_relationship !== "self";
export const signedOn = (s: Signed) => new Date(s.signed_at).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric" });

// 2. To Charlie, the moment a form is signed. The signed form is attached.
export function coachMail(s: Signed, hasAccount: boolean, attached = true): Mail {
  const minor = isMinorForm(s);
  return build({
    subject: `Signed paperwork: ${s.athlete_name}`,
    peek: attached ? "The signed form is attached." : "The signed form is saved in the app.",
    title: `${s.athlete_name} signed`,
    lines: [attached ? "The signed form is attached. It's also saved on the athlete's account." : "The signed form is saved in the app, but it couldn't be attached here. You can download it there.", hasAccount ? "They already have an account, so nothing else changes." : `Next, we email ${minor ? "the athlete and the parent" : "them"} a link to create a password.`],
    facts: [["Athlete", s.athlete_name], ["Athlete's email", s.athlete_email], ...(minor ? [[s.signer_relationship === "guardian" ? "Legal guardian" : "Parent", s.signer_name], ["Their email", s.signer_email]] as [string, string][] : []), ["Emergency contact", `${s.emergency_name}, ${s.emergency_phone}`], ["Signed", signedOn(s)]],
    button: ["Open the app", LOGIN],
  });
}

// Only when the account or a password email didn't work after signing.
export function troubleMail(s: Signed, made: boolean): Mail {
  return build({
    subject: `Needs you: ${s.athlete_name}'s account`,
    peek: made ? "A password email didn't go out." : "The account wasn't created.",
    title: made ? "A password email didn't go out" : "An account wasn't created",
    lines: [`${s.athlete_name} signed the paperwork, and the signed form is saved.`, made ? "Their account is ready, but an email with a password link didn't send. Open Athletes, choose them, and send a new link under Account." : "Open Athletes, find them under Consent forms, and tap Create account."],
    button: ["Open the app", LOGIN],
  });
}

// 3. The signer's own copy. The signed form is attached.
export function copyMail(s: Signed, hasAccount: boolean): Mail {
  return build({
    subject: "Your signed copy",
    peek: "Your signed form is attached. Keep it for your records.",
    title: "You're signed",
    lines: [hello(s.signer_name), `Thank you. The form you signed on ${signedOn(s)} is attached. Keep it for your records.`, hasAccount ? "There's already an account for this athlete, so sign in as usual." : "Next, look for an email with a link to create a password."],
    notes: ["Questions? Just reply to this email."],
  });
}

// 4. The link to create a password: one for the athlete, one for the parent of an athlete under 18.
const KEEP = ["The link works once and lasts 14 days. Please don't forward it.", "Didn't expect this? You can ignore it. Questions? Just reply."];
export function passwordMail(s: Signed, url: string): Mail {
  return build({
    subject: "Create your password",
    peek: "Your training account is ready.",
    title: "Your account is ready",
    lines: [hello(s.athlete_name), "The paperwork is done. Create a password and you're in.", "In the app you can see your workouts, log your lifts and message Charlie."],
    facts: [["You'll sign in with", s.athlete_email]],
    button: ["Create my password", url],
    notes: KEEP,
  });
}
export function parentMail(s: Signed, url: string): Mail {
  const kid = firstName(s.athlete_name) || "your athlete";
  return build({
    subject: "Create your parent password",
    peek: `Follow ${kid}'s training with your own login.`,
    title: "Your parent account is ready",
    lines: [hello(s.signer_name), `The paperwork is done, and ${kid} got an email to create a password too.`, `With your own login you can see ${kid}'s workouts, progress and messages with Charlie.`],
    facts: [["You'll sign in with", s.signer_email]],
    button: ["Create my password", url],
    notes: KEEP,
  });
}
