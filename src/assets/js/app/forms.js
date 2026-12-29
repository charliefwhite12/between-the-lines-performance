// The coach's list of consent forms: who has been sent one, who signed, and a Create account button for the rare signed form whose account couldn't be made.
import { sb, forms, h, act, toast, fmt } from "./lib.js?v=4";
import { downloadButton } from "./paperwork.js?v=1";

// Before the form exists in the database, or if it can't load, the athletes page still works without it.
export const loadForms = () => sb.from("consent_forms").select("id, email, name, inquiry_id, invite_id, athlete_id, created_at, expires_at, emailed_at, signed_at, athlete_name, athlete_email, date_of_birth, signer_name, signer_relationship, signer_email, emergency_name, emergency_phone, document_version, athlete_signature").order("created_at", { ascending: false }).limit(500).then(({ data, error }) => { if (error) console.error(error); return data ?? []; });
export const formRequired = () => sb.from("agreement_documents").select("version").eq("code", "training-consent").eq("is_active", true).limit(1).then(({ data }) => !!data?.length);

export const signedFor = (list, i) => list.find((f) => f.signed_at && (f.invite_id === i.id || f.athlete_email === i.email));
// The small line under someone waiting to set up. Parents follow their athlete.
export const formLine = (list, required, athlete) => { const f = signedFor(list, athlete); return f ? `Paperwork signed ${fmt(f.signed_at, { month: "short", day: "numeric" })}` : required ? "Paperwork not signed yet" : null; };

const row = (k, v) => h("p", { class: "meta" }, `${k}: ${v}`);
const details = (f) => h("details", {}, h("summary", {}, "View form"),
  row("Athlete", `${f.athlete_name}, born ${fmt(f.date_of_birth, { month: "short", day: "numeric", year: "numeric" })}`), row("Athlete's email", f.athlete_email),
  ...(f.signer_relationship === "self" ? [] : [row("Athlete's signature", f.athlete_signature)]),
  row("Signed by", `${f.signer_name} (${f.signer_relationship === "self" ? "athlete" : f.signer_relationship}), ${f.signer_email}`),
  row("Emergency contact", `${f.emergency_name}, ${f.emergency_phone}`), row("Signed", `${new Date(f.signed_at).toLocaleString()}, form version ${f.document_version}`), downloadButton(f));

// taken: emails that already have an account or are waiting for one. again() redraws the page.
export function formsCard(list, taken, again) {
  const small = (text, fn, label) => h("button", { type: "button", class: "btn secondary small", onclick: act(fn), "aria-label": label }, text);
  // Unsigned forms that came from a setup link show up under Waiting to set up instead.
  const signed = list.filter((f) => f.signed_at), open = list.filter((f) => !f.signed_at && !f.invite_id && !signed.some((s) => s.email === f.email));
  if (!signed.length && !open.length) return null;
  const isNew = (f) => !f.athlete_id && !taken.has(f.athlete_email);
  signed.sort((a, b) => isNew(b) - isNew(a));
  const ready = signed.filter(isNew).length;
  return h("details", { class: "card", open: !!ready }, h("summary", {}, `Consent forms${ready ? ` (${ready} without an account)` : ""}`),
    h("div", { class: "list" },
      signed.map((f) => h("div", { class: "item wraps" }, h("span", { class: "grow" }, h("strong", {}, f.athlete_name), h("small", { class: "state good", style: "display:block" }, `Signed ${fmt(f.signed_at, { month: "short", day: "numeric" })}`), details(f)),
        isNew(f) ? h("span", { class: "pair-btns" }, small("Create account", async () => { const { account: a } = await forms("open", { id: f.id }); toast(a.state !== "made" ? `There's already an account for ${f.athlete_email}.` : a.athlete ? `Account created. We emailed ${f.athlete_email} a link to create a password.` : "Account created, but the password email didn't go out. Send a new link from their Account tab.", a.state === "made" && !a.athlete); await again(); }, `Create an account for ${f.athlete_name}`)) : null)),
      open.map((f) => h("div", { class: "item wraps" }, h("span", { class: "grow" }, h("strong", {}, f.name || f.email), h("small", { style: "display:block" }, f.email), h("small", { class: "state warn", style: "display:block" }, !f.emailed_at ? "The form email didn't go out" : new Date(f.expires_at) < new Date() ? "The form link expired" : `Form sent ${fmt(f.emailed_at, { month: "short", day: "numeric" })}, not signed yet`)),
        h("span", { class: "pair-btns" }, small("Send again", async () => {
          const r = await forms("resend", { id: f.id });
          toast(r.sent ? `Paperwork emailed to ${f.email}.` : "The email didn't go out. Try again in a few minutes.", !r.sent);
          await again();
        }, `Send the form to ${f.email} again`))))));
}
