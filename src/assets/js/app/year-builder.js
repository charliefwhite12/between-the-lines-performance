// Puts a full year of programs together: pick a level, say when the season starts, adjust, add it to one athlete or a whole team.
import { sb, ok, h, field, options, act, toast, today, fmt } from "./lib.js?v=4";
import { dateField } from "./dates.js?v=4";
import { ask } from "./ask.js?v=1";
import { tracksOf, fillYear, dated, nextMonday, mondayOf, seasonGuess } from "./year.js?v=1";

const short = (d, y) => fmt(d, { month: "short", day: "numeric", ...(y && { year: "numeric" }) });
export const loadTemplates = async () => ok(await sb.from("programs").select("id, title, summary, updated_at, program_modules(week)").is("athlete_id", null).order("title"))
  .map(({ program_modules: m, ...t }) => ({ ...t, weeks: Math.max(0, ...m.map((x) => x.week)), workouts: m.length }));

// A year at a glance: each program as wide as it is long.
export const strip = (parts) => h("div", { class: "yr-strip", role: "img", "aria-label": parts.map((p) => `${p.name}, ${p.weeks} weeks`).join(", ") },
  parts.map((p, i) => h("i", { style: `flex-grow:${p.weeks};--i:${i};--n:${Math.max(1, parts.length - 1)}`, title: `${p.name}, ${p.weeks} weeks` })));

// people: [{ id, name }]. who: what to call them ("Jack", "Hawks"). Runs onDone after the year is on their calendars.
export function yearBuilder({ templates, people, who, onDone, first }) {
  const { tracks } = tracksOf(templates), ready = templates.filter((t) => t.weeks), byId = new Map(ready.map((t) => [t.id, t]));
  if (!ready.length) return h("p", { class: "empty" }, "Write a program in the Programs tab first.");
  let track = tracks.find((t) => t.name === first) ?? tracks[0], slots = [];
  const start = dateField("Start training", nextMonday(today()), { changed: () => fill() }), season = dateField("First game of the season", seasonGuess(today()), { changed: () => fill() });
  const level = h("select", { onchange: () => { track = tracks.find((t) => t.name === level.value); fill(); } }, options([...tracks.map((t) => [t.name, t.name]), ["", "Build my own"]], track?.name ?? ""));
  // Inside the chosen level the name is short ("5. Power and Speed"), so it fits on a phone. Others keep their full name.
  const label = (x) => { const b = track?.blocks.find((k) => k.id === x.id); return b?.short ? `${b.n}. ${b.short}` : x.title; };
  const body = h("div", { class: "yr-body" }), live = h("input", { type: "checkbox" });
  // Programs run Monday to Sunday, so the year begins on the Monday of the week that was picked.
  const from = () => mondayOf(start.value());
  const fill = () => { season.el.hidden = !track; if (!start.value() || (track && !season.value())) return; slots = track ? fillYear(track, from(), season.value()) : slots.length ? slots : [{ id: ready[0].id, from: 1, weeks: ready[0].weeks }]; draw(); };
  const swap = (i, j) => { [slots[i], slots[j]] = [slots[j], slots[i]]; draw(); };
  function draw() {
    const plan = dated(slots, from()), total = slots.reduce((n, s) => n + s.weeks, 0);
    body.replaceChildren(...[
      plan.length ? strip(plan.map((s) => ({ name: byId.get(s.id).title, weeks: s.weeks }))) : null,
      h("ol", { class: "yr-list" }, plan.map((s, i) => {
        const t = byId.get(s.id), set = (v) => { slots[i] = { ...slots[i], ...v }; draw(); };
        return h("li", {}, h("div", { class: "yr-when" }, h("b", {}, `${short(s.starts_on)} to ${short(s.ends_on)}`), h("small", {}, s.weeks === t.weeks ? `All ${t.weeks} weeks` : `Weeks ${s.from} to ${s.from + s.weeks - 1} of ${t.weeks}`)),
          field("Program", h("select", { onchange: (e) => set({ id: e.target.value, from: 1, weeks: byId.get(e.target.value).weeks }) }, options(ready.map((x) => [x.id, label(x)]), s.id))),
          field("Weeks", h("select", { onchange: (e) => set({ weeks: Number(e.target.value) }) }, options(Array.from({ length: t.weeks - s.from + 1 }, (_, n) => [String(n + 1), String(n + 1)]), String(s.weeks)))),
          h("div", { class: "yr-tools" }, h("button", { type: "button", class: "link", "aria-label": `Move ${t.title} earlier`, disabled: i === 0, onclick: () => swap(i, i - 1) }, "↑"), h("button", { type: "button", class: "link", "aria-label": `Move ${t.title} later`, disabled: i === plan.length - 1, onclick: () => swap(i, i + 1) }, "↓"),
            h("button", { type: "button", class: "link", "aria-label": `Take ${t.title} out`, onclick: () => { slots.splice(i, 1); draw(); } }, "Take out")));
      })),
      h("div", { class: "actions" }, h("button", { type: "button", class: "btn secondary small", onclick: () => { const t = track?.blocks[0] ?? ready[0]; slots.push({ id: t.id, from: 1, weeks: t.weeks }); draw(); } }, "Add another program")),
      plan.length ? h("p", { class: "yr-sum" }, `${total} week${total === 1 ? "" : "s"}, ending ${short(plan.at(-1).ends_on, true)}.`) : h("p", { class: "empty" }, "Nothing in the year yet."),
    ].filter(Boolean));
  }
  fill();
  return h("form", { class: "yr", onsubmit: act(async () => {
    if (!slots.length) throw new Error("Add at least one program.");
    if (!start.value() || from() < mondayOf(today())) throw new Error("Pick a start date from this week on.");
    const plan = dated(slots, from()), last = plan.at(-1).ends_on;
    // Anything already planned in those dates: replace it or keep both. Finished workouts always stay.
    const ps = ok(await sb.from("programs").select("starts_on, program_modules(week, day)").in("athlete_id", people.map((p) => p.id)));
    const busy = ps.flatMap((p) => p.program_modules.map((m) => new Date(Date.parse(p.starts_on) + ((m.week - 1) * 7 + m.day - 1) * 864e5).toISOString().slice(0, 10))).filter((d) => d >= from() && d <= last).length;
    let how = "keep";
    if (busy) how = await ask("Some of those days already have workouts", `${busy} workout${busy === 1 ? " is" : "s are"} already planned between ${short(from())} and ${short(last, true)}. Replace them, or keep both? Workouts that were started always stay.`, [["replace", "Replace"], ["keep", "Keep both"]]);
    if (!how) return;
    const done = [];
    for (const p of people) {
      try { ok(await sb.rpc("assign_year", { p_athlete: p.id, p_blocks: plan.map((s) => ({ template: s.id, starts_on: s.starts_on, from_week: s.from, weeks: s.weeks })), p_replace: how === "replace", p_publish: live.checked })); done.push(p); }
      catch (e) { throw new Error(done.length ? `Added for ${done.map((x) => x.name).join(", ")}, then stopped at ${p.name}. ${e.message}` : e.message); }
    }
    toast(live.checked ? `The year is on ${who}'s calendar.` : `The year is on ${who}'s calendar as a draft. Publish it when it's ready.`);
    await onDone?.(from());
  }) }, h("div", { class: "grid3" }, field("Level", level), start.el, season.el), body,
    h("label", { class: "check" }, live, h("span", {}, "Let athletes see it right away")), h("button", { class: "btn", type: "submit" }, people.length > 1 ? `Add to all ${people.length} calendars` : "Add the year"));
}
