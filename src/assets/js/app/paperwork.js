// The signed forms on an athlete's account, each with a PDF to download. Athletes, their parents and coaches all see the same card.
import { sb, forms, h, act, fmt } from "./lib.js?v=4";

export const downloadButton = (f) => h("button", { type: "button", class: "btn secondary small", "aria-label": `Download the signed form for ${f.athlete_name}`, onclick: act(async () => {
  const { name, pdf } = await forms("download", { id: f.id });
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], { type: "application/pdf" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}) }, "Download");

// Returns a card, or null when nothing is signed. empty: what to show instead of null, like a button to send the paperwork.
export async function paperwork(athleteId, empty = null) {
  const { data, error } = await sb.from("consent_forms").select("id, athlete_name, signed_at").eq("athlete_id", athleteId).not("signed_at", "is", null).order("signed_at", { ascending: false });
  if (error) console.error(error);
  if (!data?.length && !empty) return null;
  return h("section", { class: "card" }, h("h3", {}, "Paperwork"), data?.length ? h("div", { class: "list" }, data.map((f) => h("div", { class: "item wraps" },
    h("span", { class: "grow" }, h("strong", {}, "Consent and liability form"), h("small", { style: "display:block" }, `Signed ${fmt(f.signed_at, { month: "short", day: "numeric", year: "numeric" })}`)), downloadButton(f)))) : empty);
}
