// Games, tournaments and showcases: the form that reports one, the list of what's coming, and the athlete's panel for both.
// Used by the athlete app, the coach side and the club page. The look is in assets/css/dates-report.css.
import { sb, ok, h, field, act, toast, today, fmt } from "./lib.js?v=4";
import { dateField } from "./dates.js?v=4";
import { ask } from "./ask.js?v=1";

export const EVENTS = [["game", "Game"], ["tournament", "Tournament"], ["showcase", "Showcase"]];
const eventName = (k) => EVENTS.find(([v]) => v === k)?.[1] ?? "Game";
const HINT = { game: "vs. Calvert Hall", tournament: "Summer Slam", showcase: "Fall Showcase" };
const short = (d) => fmt(d, { month: "short", day: "numeric" });
export const span = (e) => (e.starts_on === e.ends_on ? fmt(e.starts_on) : `${short(e.starts_on)} to ${short(e.ends_on)}`);
const soon = (e) => { const n = Math.round((Date.parse(e.starts_on) - Date.parse(today())) / 864e5); return n < 0 ? "on now" : n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`; };

// One event in a list. `from` is a word on who added it, `remove` runs on the button at the end.
export const eventRow = (e, { from, remove } = {}) => h("div", { class: "ev-row" },
  h("span", { class: "ev-text" }, h("b", {}, e.title), h("small", {}, h("span", {}, `${eventName(e.kind)}, ${span(e)}${from ? "," : ""}`), from ? [" ", h("span", {}, from)] : null)),
  h("span", { class: "ev-soon" }, soon(e)),
  remove ? h("button", { type: "button", class: "ev-x", "aria-label": `Remove ${e.title}`, onclick: act(remove) }, "Remove") : null);

// save({ kind, title, starts_on, ends_on }) does the storing. `extra` is anything to show above the button.
export function eventForm({ save, extra, day = "", button = "Add date", btn = "btn" }) {
  let kind = "game", last = null;
  const year = Number(today().slice(0, 4)), years = [String(year), String(year + 1)];
  const title = h("input", { required: true, maxlength: 120, autocomplete: "off", placeholder: HINT.game }), slot = h("div", { class: "ev-last", hidden: true });
  const start = dateField("Date", day, { years, changed: () => line() });
  // A tournament or showcase can run several days. The last day follows the first until it's set later.
  const line = () => {
    slot.hidden = kind === "game";
    start.el.querySelector("label").textContent = kind === "game" ? "Date" : "First day";
    if (kind === "game" || !start.value()) { if (kind !== "game" && !last) slot.hidden = true; return; }
    if (!last || !last.value() || last.value() < start.value()) { last = dateField("Last day", start.value(), { years }); slot.replaceChildren(last.el); }
  };
  const kinds = h("div", { class: "ev-kinds", role: "group", "aria-label": "Type" }, EVENTS.map(([v, name]) => h("button", { type: "button", "data-v": v, "aria-pressed": String(v === kind), onclick: () => {
    kind = v; title.placeholder = HINT[v]; for (const b of kinds.children) b.setAttribute("aria-pressed", String(b.dataset.v === v)); line();
  } }, name)));
  return h("form", { class: "ev-form", onsubmit: act(async () => {
    const starts_on = start.value(), ends_on = kind === "game" ? starts_on : last?.value() || starts_on;
    if (!title.value.trim()) throw new Error("Give it a name first.");
    if (starts_on < today()) throw new Error("That date has passed. Pick one from today on.");
    if (ends_on < starts_on) throw new Error("The last day comes before the first day.");
    if (Date.parse(ends_on) - Date.parse(starts_on) > 9 * 864e5) throw new Error("Keep one event to 10 days or fewer.");
    await save({ kind, title: title.value.trim().replace(/\s+/g, " "), starts_on, ends_on });
  }) }, kinds, h("div", { class: "ev-fields" }, field("Name", title), start.el, slot), extra, h("button", { class: btn, type: "submit" }, button));
}

export const upcoming = (list) => list.filter((e) => e.ends_on >= today()).sort((a, b) => (a.starts_on < b.starts_on ? -1 : a.starts_on > b.starts_on ? 1 : 0));

// The athlete's panel. Row-level rules in the database decide what each person can read and change.
// onChange runs after a date is added or removed, so the calendar above can load again.
export function reportDates({ athlete, readOnly, onChange }) {
  const list = h("div", { class: "ev-list", "aria-live": "polite" }), slot = h("div", { class: "ev-slot" });
  const el = h("section", { class: "ax-panel ev-panel", id: "report-dates" }, h("h3", {}, "Games and events"),
    h("p", {}, readOnly ? "Charlie plans training around these." : "Add your games, tournaments and showcases. Charlie plans your training around them so you show up fresh."), list, slot);
  const load = async () => {
    const mine = upcoming(ok(await sb.from("competitions").select("*").gte("ends_on", today()).order("starts_on")).filter((c) => c.athlete_id === athlete.id || (c.team && c.team === athlete.team)));
    list.replaceChildren(...(mine.length ? mine.map((e) => eventRow(e, { from: e.team ? "from your team" : e.source === "coach" ? "from Charlie" : null, remove: !readOnly && e.source === "athlete" ? async () => {
      if (!await ask(`Remove ${e.title}?`, `It comes off your calendar for ${span(e)}. Charlie can put any changed workouts back.`, [[true, "Remove", true]])) return;
      ok(await sb.from("competitions").delete().eq("id", e.id).select("id").single()); toast("Removed."); await load(); onChange?.();
    } : null })) : [h("p", { class: "ev-none" }, "No dates yet.")]));
  };
  const closed = () => slot.replaceChildren(h("button", { type: "button", class: "ax-cta", onclick: opened }, "Add a date"));
  const opened = () => {
    slot.replaceChildren(eventForm({ btn: "ax-cta", save: async (v) => {
      ok(await sb.from("competitions").insert({ ...v, athlete_id: athlete.id, source: "athlete", created_by: athlete.id }).select("id").single());
      toast("Added. Charlie will plan around it."); closed(); await load(); onChange?.();
    } }), h("button", { type: "button", class: "ev-cancel", onclick: () => { closed(); slot.firstChild.focus(); } }, "Cancel"));
    slot.querySelector("input").focus({ preventScroll: true });
  };
  if (!readOnly) closed();
  load().catch((e) => list.replaceChildren(h("p", { class: "ev-none" }, e.message)));
  return el;
}
