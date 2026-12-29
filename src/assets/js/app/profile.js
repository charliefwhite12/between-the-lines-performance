// The Profile tab: five account details, the plan and payments, the signed forms, and signing out. Kept this short on purpose.
import { sb, ok, h, field, toast, act, fmt } from "./lib.js?v=4";
import { dashed, dashWhileTyping } from "./phone.js?v=1";
import { showBilling } from "./billing-view.js?v=2";

// What an athlete may change about themselves. The database refuses the rest (email, birthday, role), and the coach sets the team.
const EDITS = [["phone", "Phone", { type: "tel", autocomplete: "tel", maxlength: 32 }], ["position", "Position", { maxlength: 60 }]];

export function profileTab({ athlete, readOnly, extras = [], signOut }) {
  const about = h("section", { class: "ax-about" }), bill = h("div", { class: "app bill ax-bill" }, h("p", { class: "ax-loading" }, "Loading your plan"));
  const initials = (athlete.full_name ?? "").trim().split(/\s+/).filter(Boolean).map((w) => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join("").toUpperCase() || "BTL";
  const rows = () => [["Phone", athlete.phone && dashed(athlete.phone)], ["Email", athlete.email], ["Birthday", athlete.date_of_birth && fmt(athlete.date_of_birth, { month: "long", day: "numeric", year: "numeric" })], ["Position", athlete.position], ["Team", athlete.team]];
  const view = () => {
    about.replaceChildren(h("div", { class: "ax-about-top" }, h("h2", {}, "Account"), readOnly ? null : h("button", { type: "button", class: "ax-act", onclick: edit }, "Edit")),
      h("dl", {}, rows().filter(([, v]) => v || !readOnly).map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", { class: v ? null : "none", style: `--n:${String(v ?? "").length || 1}` }, ...(v ? String(v).split(/(?=@)/).flatMap((x, i) => (i ? [h("wbr"), x] : [x])) : ["Not added yet"]))))));
  };
  const edit = () => {
    const inputs = EDITS.map(([key, name, attrs]) => [key, name, key === "phone" ? dashWhileTyping(h("input", { ...attrs, value: dashed(athlete.phone) })) : h("input", { ...attrs, value: athlete[key] ?? "" })]);
    const form = h("form", { class: "ax-edit", onsubmit: act(async () => {
      const next = Object.fromEntries(inputs.map(([key, , el]) => [key, el.value.trim() || null]));
      Object.assign(athlete, ok(await sb.from("profiles").update(next).eq("id", athlete.id).select("phone, position").single()));
      toast("Profile saved"); view();
    }) }, inputs.map(([, name, el]) => field(name, el)), h("p", { class: "ax-hint" }, "To change your name, email or birthday, message Charlie in the chat."),
      h("div", { class: "ax-edit-btns" }, h("button", { type: "submit", class: "ax-cta" }, "Save"), h("button", { type: "button", class: "ax-act", onclick: view }, "Cancel")));
    about.replaceChildren(h("div", { class: "ax-about-top" }, h("h2", {}, "Account")), form);
    inputs[0][2].focus();
  };
  view();
  showBilling(bill).catch(() => {});
  return [
    h("header", { class: "ax-me" }, h("span", { class: "ax-face", "aria-hidden": "true" }, initials), h("h1", {}, athlete.full_name || "Your profile")),
    about,
    h("section", { class: "ax-plan-box" }, h("h2", {}, "Billing"), bill),
    ...extras,
    h("button", { type: "button", class: "ax-act ax-out", onclick: signOut }, "Sign out"),
  ];
}
