// The Profile tab: who the athlete is, their season so far, then the plan and payments, and signing out.
import { sb, ok, h, field, options, toast, act, fmt } from "./lib.js?v=4";
import { showBilling } from "./billing-view.js?v=1";

const YEAR = new Date().getFullYear();
// What an athlete may change about themselves. The database refuses the rest (email, birthday, role), and the coach sets the team.
const EDITS = [["phone", "Phone", { type: "tel", autocomplete: "tel", maxlength: 32 }], ["school", "School", { maxlength: 120 }], ["grad_year", "Graduation year", null], ["sport", "Sport", { maxlength: 60 }], ["position", "Position", { maxlength: 60 }]];

export function profileTab({ athlete, readOnly, stats, extras = [], signOut }) {
  const about = h("section", { class: "ax-about" }), bill = h("div", { class: "app bill ax-bill" }, h("p", { class: "ax-loading" }, "Loading your plan"));
  const initials = (athlete.full_name ?? "").trim().split(/\s+/).filter(Boolean).map((w) => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join("").toUpperCase() || "BTL";
  const line = h("p", {}), sub = () => { line.textContent = [athlete.position, athlete.team || athlete.school].filter(Boolean).join(", ") || "Between the Lines athlete"; };
  const rows = () => [["Email", athlete.email], ["Phone", athlete.phone], ["Birthday", athlete.date_of_birth && fmt(athlete.date_of_birth, { month: "long", day: "numeric", year: "numeric" })], ["School", athlete.school], ["Graduation year", athlete.grad_year], ["Sport", athlete.sport], ["Position", athlete.position], ["Team", athlete.team]];
  const view = () => {
    sub();
    about.replaceChildren(h("div", { class: "ax-about-top" }, h("h2", {}, "Account"), readOnly ? null : h("button", { type: "button", class: "ax-act", onclick: edit }, "Edit")),
      h("dl", {}, rows().filter(([, v]) => v || !readOnly).map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", { class: v ? null : "none" }, v ? String(v) : k === "Team" ? "Your coach adds this" : "Not added yet")))));
  };
  const edit = () => {
    const inputs = EDITS.map(([key, name, attrs]) => [key, name, attrs ? h("input", { ...attrs, value: athlete[key] ?? "" })
      : h("select", {}, options([["", "Not set"], ...[...new Set([athlete[key], ...Array.from({ length: 12 }, (_, i) => YEAR + i)].filter(Boolean))].sort().map((y) => [String(y), String(y)])], String(athlete[key] ?? "")))]);
    const form = h("form", { class: "ax-edit", onsubmit: act(async () => {
      const next = Object.fromEntries(inputs.map(([key, , el]) => [key, el.value.trim() || null]));
      if (next.grad_year) next.grad_year = Number(next.grad_year);
      Object.assign(athlete, ok(await sb.from("profiles").update(next).eq("id", athlete.id).select("phone, school, grad_year, sport, position").single()));
      toast("Profile saved"); view();
    }) }, inputs.map(([, name, el]) => field(name, el)), h("p", { class: "ax-hint" }, "To change your name, email or birthday, message Charlie in the chat."),
      h("div", { class: "ax-edit-btns" }, h("button", { type: "submit", class: "ax-cta" }, "Save"), h("button", { type: "button", class: "ax-act", onclick: view }, "Cancel")));
    about.replaceChildren(h("div", { class: "ax-about-top" }, h("h2", {}, "Account")), form);
    inputs[0][2].focus();
  };
  view();
  showBilling(bill).catch(() => {});
  return [
    h("header", { class: "ax-me" }, h("span", { class: "ax-face", "aria-hidden": "true" }, initials), h("div", {}, h("h1", {}, athlete.full_name || "Your profile"), line)),
    h("dl", { class: "ax-stats" }, stats.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v)))),
    about, ...extras,
    h("section", { class: "ax-plan-box" }, h("h2", {}, "Plan and billing"), bill),
    h("button", { type: "button", class: "ax-act ax-out", onclick: signOut }, "Sign out"),
  ];
}
