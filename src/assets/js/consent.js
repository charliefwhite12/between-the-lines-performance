// The consent and liability form. The link holds a private code, plus the setup link's code when they came from there.
import { forms, h, field } from "./app/lib.js?v=4";
import { birthday } from "./app/dates.js?v=4";

const $ = (id) => document.getElementById(id);
const [token, setup] = location.hash.slice(1).split(".");
const form = $("consent-form"), title = $("consent-title"), intro = $("consent-intro"), body = $("consent-body");

const age = (iso) => { const [y, m, d] = iso.split("-").map(Number), n = new Date(); return n.getFullYear() - y - (n.getMonth() + 1 < m || (n.getMonth() + 1 === m && n.getDate() < d) ? 1 : 0); };

// "## " starts a heading and "- " a bullet. Everything goes in as plain text.
function terms(text) {
  const out = [];
  for (const line of text.split("\n").filter((l) => l.trim())) {
    if (line.startsWith("## ")) out.push(h("h2", {}, line.slice(3)));
    else if (line.startsWith("- ")) {
      if (out.at(-1)?.tagName !== "UL") out.push(h("ul", {}));
      out.at(-1).append(h("li", {}, line.slice(2)));
    } else out.push(h("p", {}, line));
  }
  return out;
}

function done(text) {
  title.textContent = "Form signed";
  intro.textContent = text;
  body.hidden = form.hidden = true;
  if (setup) { $("consent-next").href = `setup.html#${setup}`; $("consent-next").hidden = false; }
  scrollTo(0, 0);
}

// What happens after signing. The account is made on the spot, unless they already have one or a setup link.
function next({ account: a, email, athlete_email }) {
  if (setup) return "You can finish setting up the account now.";
  if (a?.state === "exists") return `There's already an account for ${athlete_email}, so sign in as usual.`;
  if (a?.state === "invited") return `Next, use the account setup link we already emailed to ${athlete_email}.`;
  if (a?.state !== "made") return "Charlie will be in touch about the account.";
  if (!a.athlete || a.parent === false) return "The account is ready, but a login email didn't go out. Ask Charlie for a new link.";
  return `The account is ready. We emailed a link to log in to ${athlete_email}${email !== athlete_email ? `, and a parent login to ${email}` : ""}.`;
}

function build(f) {
  const input = (name, label, props = {}) => { const el = h("input", { name, required: true, maxlength: 120, ...props }); return { el: field(label, el), input: el }; };
  const fixed = f.athlete;
  const athlete = input("athlete_name", "Athlete's full name", { value: fixed?.name ?? "", autocomplete: "off" });
  const email = input("athlete_email", "Athlete's email", { type: "email", maxlength: 254, value: fixed?.email ?? "", readonly: !!fixed, autocomplete: "off" });
  const parentEmail = input("signer_email", "Parent or guardian's email", { type: "email", maxlength: 254, autocomplete: "email", value: fixed && f.email !== fixed.email ? f.email : "" });
  const rel = h("select", { name: "relationship", required: true }, [["", "Choose one"], ["parent", "Parent"], ["guardian", "Legal guardian"]].map(([v, t]) => h("option", { value: v }, t)));
  const parentName = input("parent_name", "Parent or guardian's full name", { autocomplete: "name" });
  const parent = h("div", { class: "part" }, h("h2", {}, "Parent or guardian"), h("p", { class: "note" }, "The athlete is under 18, so a parent or legal guardian fills this in and signs\u00a0too."), h("div", { class: "two" }, parentName.el, field("Relationship to the athlete", rel)), parentEmail.el);
  const helpName = input("emergency_name", "Emergency contact's name"), helpPhone = input("emergency_phone", "Emergency contact's phone", { type: "tel", maxlength: 32, minlength: 7, autocomplete: "off" });
  const own = input("athlete_signature", "Athlete's signature (type full name)", { autocomplete: "off" });
  const sign = input("signer_name", "", { autocomplete: "off" }), signLabel = sign.el.querySelector("label");
  const agreeText = h("span", {}), agree = h("input", { type: "checkbox", required: true }), esign = h("input", { type: "checkbox", required: true });
  const status = h("p", { class: "status", role: "status", "aria-live": "polite" }), button = h("button", { class: "btn", type: "submit" }, "Sign the form");

  let dob = fixed?.date_of_birth ?? "", minor = false;
  const sync = () => {
    minor = !!dob && age(dob) < 18;
    parent.hidden = own.el.hidden = !minor;
    rel.required = parentEmail.input.required = parentName.input.required = own.input.required = minor;
    signLabel.textContent = minor ? "Parent's signature (type full name)" : "Your signature (type full name)";
    agreeText.textContent = minor ? "I'm this athlete's parent or legal guardian. I've read this form, including the release of liability, and I agree to it for the athlete and for\u00a0myself." : "I've read this form, including the release of liability, and I agree to\u00a0it.";
  };
  const born = fixed?.date_of_birth ? null : birthday("Athlete's date of birth", "", (v) => { dob = v; sync(); });
  sync();

  form.append(
    h("h2", {}, "The athlete"), h("div", { class: "two" }, athlete.el, email.el), ...(born ? [born.el] : []),
    parent,
    h("h2", {}, "Emergency contact"), h("div", { class: "two" }, helpName.el, helpPhone.el),
    h("h2", {}, "Sign"),
    h("p", { class: "note" }, "The ", h("a", { href: "privacy.html", target: "_blank" }, "Privacy Policy"), " explains how we use and protect this\u00a0information."),
    h("label", { class: "check" }, agree, agreeText),
    h("label", { class: "check" }, esign, h("span", {}, "I agree to sign online and to get my copy by email.")),
    own.el, sign.el, button, status);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    status.className = "status";
    if (!form.reportValidity()) return;
    button.disabled = true;
    status.textContent = "Saving…";
    try {
      const r = await forms("sign", { token, form: { ...Object.fromEntries(new FormData(form)), date_of_birth: dob, relationship: minor ? rel.value : "self", version: String(f.version), agree: agree.checked, esign: esign.checked } });
      done(`Thank you. ${next(r)} ${r.copied ? `A copy of the form is on its way to ${r.email}.` : "Your form is saved, but the email with your copy didn't go out. Ask Charlie for one."}`);
    } catch (e) {
      status.textContent = e.message;
      status.className = "status error";
      button.disabled = false;
    }
  });
}

try {
  const f = await forms("peek", { token });
  if (f.signed) done(`The form for ${f.athlete_name} is already signed. There's nothing left to do here.`);
  else {
    title.textContent = f.title;
    intro.textContent = "Read the form, then fill in the details and sign at the bottom. If the athlete is under 18, a parent or legal guardian has to sign\u00a0too.";
    body.replaceChildren(...terms(f.body));
    build(f);
    body.hidden = form.hidden = false;
  }
} catch (e) { intro.textContent = e.message; }
