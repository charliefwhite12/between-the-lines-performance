// One athlete's calendar on the coach side: everything planned, in one place. Programs are added to it, never beside it.
import { sb, ok, h, field, options, toast, act, today, addDays, fmt, sessionDate, kindName } from "./lib.js?v=2";
import { dateField } from "./dates.js?v=2";

const ADDED = "Added workouts"; // holds single workouts that aren't part of a template
const range = (a, b) => (a === b ? fmt(a) : `${fmt(a, { month: "short", day: "numeric" })} to ${fmt(b, { month: "short", day: "numeric", year: "numeric" })}`);
const count = (n) => `${n} workout${n === 1 ? "" : "s"}`;

// A small question box. Resolves to the chosen button's value, or null when cancelled.
export const ask = (title, text, choices) => new Promise((done) => {
  let picked = null;
  const box = h("dialog", { class: "ask", "aria-label": title, onclose: () => { box.remove(); done(picked); } }, h("h3", {}, title), h("p", {}, text),
    h("div", { class: "ask-btns" }, choices.map(([value, name, bad]) => h("button", { type: "button", class: `btn small ${bad ? "danger" : "secondary"}`, onclick: () => { picked = value; box.close(); } }, name)), h("button", { type: "button", class: "link", onclick: () => box.close() }, "Cancel")));
  document.body.append(box);
  box.showModal();
});

export async function planner({ athlete, templates, edit, onChange }) {
  const id = athlete.id, first = (athlete.full_name ?? "").split(" ")[0] || "the athlete";
  const el = h("div", { class: "plan" });
  let day = today(), month = day.slice(0, 7), programs = [], workouts = [], events = [], started = new Set();

  async function load() {
    const [ps, evs, prog, logs] = await Promise.all([
      sb.from("programs").select("id, title, starts_on, is_published, program_modules(id, title, week, day, position, kind)").eq("athlete_id", id).order("starts_on").then(ok),
      sb.from("schedule_events").select("id, title, kind, on_date").eq("athlete_id", id).then(ok),
      sb.from("module_progress").select("module_id").eq("user_id", id).not("completed_at", "is", null).then(ok),
      sb.from("workout_logs").select("module_exercises(module_id)").eq("user_id", id).not("module_exercise_id", "is", null).order("performed_on", { ascending: false }).limit(1000).then(ok),
    ]);
    programs = ps; events = evs;
    started = new Set([...prog.map((x) => x.module_id), ...logs.map((l) => l.module_exercises?.module_id)]);
    workouts = ps.flatMap((p) => p.program_modules.map((m) => ({ ...m, program: p, date: sessionDate(p, m) }))).sort((a, b) => a.position - b.position);
  }
  const refresh = async () => { await load(); draw(); onChange?.(); };
  const on = (d) => [...workouts.filter((w) => w.date === d), ...events.filter((e) => e.on_date === d)];

  // ---------- Changes ----------
  const removeWorkout = async (w) => {
    if (!await ask(`Delete ${w.title}?`, `It comes off ${first}'s calendar on ${fmt(w.date)}.${started.has(w.id) ? " Logged weights stay in their progress." : ""}`, [[true, "Delete workout", true]])) return;
    // The last workout takes its program with it, so no empty program is left behind.
    if (w.program.program_modules.length === 1) ok(await sb.rpc("remove_program", { p_program: w.program.id, p_keep_started: false }));
    else ok(await sb.from("program_modules").delete().eq("id", w.id));
    toast("Workout deleted."); await refresh();
  };
  const removeEvent = async (e) => {
    if (!await ask(`Delete ${e.title}?`, `It comes off ${first}'s calendar on ${fmt(e.on_date)}.`, [[true, "Delete", true]])) return;
    ok(await sb.from("schedule_events").delete().eq("id", e.id)); toast("Deleted."); await refresh();
  };
  const removeProgram = async (p) => {
    const all = p.program_modules.length, kept = p.program_modules.filter((m) => started.has(m.id)).length;
    const how = await ask(`Delete ${p.title}?`, !all ? "It's empty, so nothing on the calendar changes." : `This takes ${count(all)} off ${first}'s calendar${kept ? `. ${first} has already started or finished ${kept}. Logged weights stay in their progress either way.` : " and can't be undone."}`,
      kept && kept < all ? [["rest", `Delete the other ${all - kept}`, true], ["all", `Delete all ${all}`, true]] : [["all", "Delete program", true]]);
    if (!how) return;
    ok(await sb.rpc("remove_program", { p_program: p.id, p_keep_started: how === "rest" }));
    toast(how === "rest" ? "The rest of the program is off the calendar." : "Program deleted."); await refresh();
  };
  const addProgram = async (template, start) => {
    const days = new Set(ok(await sb.from("program_modules").select("week, day").eq("program_id", template)).map((m) => sessionDate({ starts_on: start }, m)));
    if (!days.size) throw new Error("That program has no workouts in it yet.");
    const clash = workouts.filter((w) => days.has(w.date)), busy = clash.filter((w) => !started.has(w.id)).length;
    let how = "keep";
    if (busy) how = await ask("Some days already have a workout", `${first} already has ${count(busy)} on these days. Replace ${busy === 1 ? "it" : "them"}, or keep both?${clash.length > busy ? ` Workouts ${first} already started stay.` : ""}`, [["replace", "Replace"], ["keep", "Keep both"]]);
    if (!how) return;
    ok(await sb.rpc("assign_program", { p_template: template, p_athlete: id, p_starts_on: start, p_replace: how === "replace" }));
    day = start; month = start.slice(0, 7);
    toast(`Added to ${first}'s calendar. Publish it when it's ready.`); await refresh();
  };
  const addWorkout = async () => {
    // Single workouts share one holder, as long as the date falls inside the 52 weeks it can cover.
    let p = programs.find((x) => x.title === ADDED && x.starts_on <= day && addDays(x.starts_on, 363) >= day);
    if (!p) {
      const monday = addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
      p = { ...ok(await sb.from("programs").insert({ title: ADDED, athlete_id: id, starts_on: monday }).select("id, starts_on").single()), program_modules: [] };
      ok(await sb.from("prescriptions").insert({ user_id: id, program_id: p.id }));
    }
    const gap = Math.round((Date.parse(day) - Date.parse(p.starts_on)) / 864e5), week = Math.floor(gap / 7) + 1;
    ok(await sb.from("program_modules").insert({ program_id: p.id, week, day: (gap % 7) + 1, position: Math.max(-1, ...p.program_modules.map((m) => m.position)) + 1, title: "Workout" }).select("id").single());
    await edit(p.id, week);
  };
  const publish = async (p) => {
    ok(await sb.from("programs").update({ is_published: !p.is_published }).eq("id", p.id).select("id").single());
    toast(p.is_published ? `Hidden from ${first}.` : `Published. ${first} can see it now.`); await refresh();
  };

  // ---------- Screen ----------
  const small = (text, fn, cls = "secondary", label) => h("button", { type: "button", class: `btn small ${cls}`, "aria-label": label, onclick: act(fn) }, text);
  function grid() {
    const start = addDays(`${month}-01`, -((new Date(`${month}-01`).getUTCDay() + 6) % 7));
    const step = (n) => () => { const d = new Date(`${month}-15`); d.setUTCMonth(d.getUTCMonth() + n); month = d.toISOString().slice(0, 7); day = month === today().slice(0, 7) ? today() : `${month}-01`; draw(); };
    const days = Array.from({ length: 42 }, (_, i) => addDays(start, i)).filter((d, i, all) => i < 35 || all[35].slice(0, 7) === month);
    return h("section", { class: "card cal" },
      h("div", { class: "cal-top" }, h("button", { type: "button", class: "cal-step", "aria-label": "Month before", onclick: step(-1) }, "‹"), h("strong", { "aria-live": "polite" }, fmt(`${month}-01`, { month: "long", year: "numeric" })), h("button", { type: "button", class: "cal-step", "aria-label": "Month after", onclick: step(1) }, "›")),
      h("div", { class: "cal-grid" }, ["M", "T", "W", "T", "F", "S", "S"].map((d) => h("small", { "aria-hidden": "true" }, d)),
        days.map((d) => {
          const items = on(d);
          return h("button", { type: "button", class: `cal-day${d.slice(0, 7) === month ? "" : " out"}${d === today() ? " now" : ""}`, "aria-pressed": String(d === day), "data-day": d, "aria-label": `${fmt(d, { weekday: "long", month: "long", day: "numeric" })}, ${items.length ? items.map((x) => x.title).join(", ") : "nothing planned"}`, onclick: () => { day = d; draw(); el.querySelector(`[data-day="${d}"]`)?.focus(); } },
            h("b", {}, String(Number(d.slice(8)))), items.map((x) => h("span", { class: `chip k-${x.kind}${x.program && !x.program.is_published ? " hid" : ""}` }, x.title)));
        })));
  }
  function dayPanel() {
    const items = on(day);
    return h("section", { class: "card" }, h("h3", {}, fmt(day, { weekday: "long", month: "long", day: "numeric" })),
      items.length ? h("div", { class: "list" }, items.map((x) => h("div", { class: "item wraps" }, h("span", { class: `kind ${x.kind}` }, kindName(x.kind)),
        h("span", { class: "grow" }, h("strong", {}, x.title), x.program ? h("small", {}, `${x.program.title}${x.program.is_published ? "" : ", draft"}${started.has(x.id) ? ", started" : ""}`) : null),
        h("span", { class: "pair-btns" }, x.program ? small("Edit", () => edit(x.program.id, x.week), "secondary", `Edit ${x.title}`) : null, small("Delete", () => (x.program ? removeWorkout(x) : removeEvent(x)), "danger", `Delete ${x.title}`))))) : h("p", { class: "empty" }, "Nothing planned."),
      h("div", { class: "actions" }, small("Add a workout", addWorkout)));
  }
  function onCalendar() {
    return programs.map((p) => {
      const dates = p.program_modules.map((m) => sessionDate(p, m)).sort();
      return h("div", { class: "item wraps" },
        h("span", { class: "grow" }, h("strong", {}, p.title), h("small", {}, dates.length ? `${range(dates[0], dates.at(-1))}, ${count(dates.length)}` : "Empty"), h("span", { class: p.is_published ? "done" : "draft" }, p.is_published ? "Published" : `Draft. ${first} can't see it yet.`)),
        h("span", { class: "pair-btns" }, small("Edit", () => edit(p.id, 1), "secondary", `Edit ${p.title}`), dates.length ? small(p.is_published ? "Hide" : "Publish", () => publish(p), p.is_published ? "secondary" : "", `${p.is_published ? "Hide" : "Publish"} ${p.title}`) : null, small("Delete", () => removeProgram(p), "danger", `Delete ${p.title}`)));
    });
  }
  let chosen = "";
  function draw() {
    const pick = h("select", { required: true, onchange: (e) => { chosen = e.target.value; } }, options([["", "Choose a program"], ...templates.map((t) => [t.id, t.title])], chosen)), start = dateField("First day", day);
    el.replaceChildren(grid(), dayPanel(),
      h("section", { class: "card" }, h("h3", {}, "Programs on this calendar"), programs.length ? h("div", { class: "list" }, onCalendar()) : h("p", { class: "empty" }, "None yet. Add one below.")),
      h("form", { class: "card", onsubmit: act(() => addProgram(pick.value, start.value())) }, h("h3", {}, "Add a program"),
        templates.length ? [h("div", { class: "grid2" }, field("Program", pick), start.el), h("button", { class: "btn", type: "submit" }, "Add to calendar")] : h("p", { class: "empty" }, "Write a program in the Programs tab first, then add it here.")));
  }
  await refresh();
  return el;
}
