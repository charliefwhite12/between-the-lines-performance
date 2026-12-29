// One athlete's calendar on the coach side: everything planned, in one place. Programs are added to it, never beside it.
import { sb, ok, h, field, options, toast, act, today, addDays, fmt, sessionDate, kindName } from "./lib.js?v=4";
import { dateField } from "./dates.js?v=4";
import { ask } from "./ask.js?v=1";
import { aroundGames } from "./around.js?v=1";
import { eventForm, eventRow, upcoming, span } from "./dates-report.js?v=1";
import { loadTemplates, yearBuilder } from "./year-builder.js?v=1";

const ADDED = "Added workouts"; // holds single workouts that aren't part of a template
const range = (a, b) => (a === b ? fmt(a) : `${fmt(a, { month: "short", day: "numeric" })} to ${fmt(b, { month: "short", day: "numeric", year: "numeric" })}`);
const count = (n) => `${n} workout${n === 1 ? "" : "s"}`;

export { ask };

// Every upcoming change worth making around games, per athlete. Without ids, looks at everyone.
export async function plansAround(ids) {
  const only = (q, col) => (ids ? q.in(col, ids) : q);
  const [people, ps, comps, decided, prog, logs] = await Promise.all([
    only(sb.from("profiles").select("id, full_name, email, team"), "id").eq("role", "client").not("date_of_birth", "is", null).order("full_name").then(ok),
    only(sb.from("programs").select("id, athlete_id, starts_on, program_modules(id, title, week, day, kind)"), "athlete_id").not("athlete_id", "is", null).then(ok),
    sb.from("competitions").select("*").gte("ends_on", addDays(today(), -3)).then(ok),
    only(sb.from("plan_changes").select("module_id, competition_id, action, athlete_id"), "athlete_id").gte("workout_date", addDays(today(), -14)).then(ok),
    only(sb.from("module_progress").select("module_id"), "user_id").not("completed_at", "is", null).order("completed_at", { ascending: false }).limit(1000).then(ok),
    only(sb.from("workout_logs").select("module_exercises(module_id)"), "user_id").not("module_exercise_id", "is", null).order("performed_on", { ascending: false }).limit(1000).then(ok),
  ]);
  const begun = new Set([...prog.map((x) => x.module_id), ...logs.map((l) => l.module_exercises?.module_id)]);
  return people.map((p) => ({ ...p, changes: aroundGames({ today: today(), events: comps.filter((c) => c.athlete_id === p.id || (c.team && c.team === p.team)), decided: decided.filter((c) => c.athlete_id === p.id),
    workouts: ps.filter((x) => x.athlete_id === p.id).flatMap((x) => x.program_modules.map((m) => ({ ...m, starts_on: x.starts_on, date: sessionDate(x, m), started: begun.has(m.id) }))) }) }));
}
export const saveChanges = async (athlete, changes, action) => ok(await sb.rpc("change_plan", { p_athlete: athlete, p_changes: changes.map((c) => ({ module_id: c.id, competition_id: c.event.id, action: action ?? c.action, to_date: c.to, reason: c.reason })) }));
const changeName = (c) => (c.action === "rest" ? "Take off" : c.action === "light" ? "Make lighter" : `Move to ${fmt(c.to)}`);

export async function planner({ athlete, templates, edit, onChange, me }) {
  const id = athlete.id, first = (athlete.full_name ?? "").split(" ")[0] || "the athlete";
  const el = h("div", { class: "plan" });
  let day = today(), month = day.slice(0, 7), programs = [], workouts = [], events = [], started = new Set(), comps = [], changed = [], full = null;

  async function load() {
    const [ps, evs, prog, logs, own, theirs, made] = await Promise.all([
      sb.from("programs").select("id, title, starts_on, is_published, program_modules(id, title, week, day, position, kind)").eq("athlete_id", id).order("starts_on").then(ok),
      sb.from("schedule_events").select("id, title, kind, on_date, label, competition_id").eq("athlete_id", id).then(ok),
      sb.from("module_progress").select("module_id").eq("user_id", id).not("completed_at", "is", null).then(ok),
      sb.from("workout_logs").select("module_exercises(module_id)").eq("user_id", id).not("module_exercise_id", "is", null).order("performed_on", { ascending: false }).limit(1000).then(ok),
      sb.from("competitions").select("*").eq("athlete_id", id).then(ok),
      athlete.team ? sb.from("competitions").select("*").eq("team", athlete.team).then(ok) : [],
      sb.from("plan_changes").select("id, module_id, competition_id, action, title, workout_date, to_date, reason, created_at").eq("athlete_id", id).order("created_at", { ascending: false }).then(ok),
    ]);
    programs = ps; events = evs; comps = [...own, ...theirs]; changed = made;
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
    const c = comps.find((x) => x.id === e.competition_id);
    if (!await ask(`Delete ${e.title}?`, c?.team ? `It comes off the calendar for everyone on ${c.team}.` : `It comes off ${first}'s calendar${c && c.starts_on !== c.ends_on ? `, ${span(c)}` : ` on ${fmt(e.on_date)}`}.`, [[true, "Delete", true]])) return;
    ok(await (c ? sb.from("competitions").delete().eq("id", c.id) : sb.from("schedule_events").delete().eq("id", e.id))); toast("Deleted."); await refresh();
  };
  const undo = async (list) => { // newest first, so each workout steps back the way it came
    for (const c of list) ok(await sb.rpc("undo_plan_change", { p_id: c.id }));
    toast(list.length === 1 ? "Workout put back." : `${list.length} workouts put back.`); await refresh();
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
      items.length ? h("div", { class: "list" }, items.map((x) => h("div", { class: "item wraps" }, h("span", { class: `kind ${x.kind}${x.label ? " wide" : ""}` }, x.label ?? kindName(x.kind)),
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
  // What to change around games. It's only a suggestion until it's approved here.
  const SHOWN = 8;
  function aroundCard() {
    const all = aroundGames({ today: today(), events: comps, decided: changed, workouts: workouts.map((w) => ({ ...w, starts_on: w.program.starts_on, started: started.has(w.id) })) });
    if (!all.length) return null;
    const list = all.slice(0, SHOWN), picked = new Set(list), go = h("button", { type: "button", class: "btn", onclick: act(async () => { const n = await saveChanges(id, list.filter((c) => picked.has(c))); toast(`${n} change${n === 1 ? "" : "s"} made.`); await refresh(); }) });
    const keep = small("Keep as planned", async () => { await saveChanges(id, list.filter((c) => picked.has(c)), "keep"); toast("Left as planned."); await refresh(); });
    const say = () => { go.textContent = `Approve ${picked.size} change${picked.size === 1 ? "" : "s"}`; go.disabled = keep.disabled = !picked.size; };
    say();
    return h("section", { class: "card around" }, h("h3", {}, "Suggested changes around games"), h("p", {}, `So ${first} shows up fresh. Nothing changes until you approve it.`),
      h("div", { class: "ar-list" }, list.map((c) => h("label", { class: "ar-row" }, h("input", { type: "checkbox", checked: true, onchange: (e) => { if (e.target.checked) picked.add(c); else picked.delete(c); say(); } }),
        h("span", { class: "ar-text" }, h("b", {}, c.title), h("small", {}, `${fmt(c.date)}. ${c.reason}`)), h("span", { class: `ar-do ${c.action}` }, changeName(c))))),
      all.length > list.length ? h("p", { class: "meta" }, `${all.length - list.length} more after these.`) : null, h("div", { class: "actions" }, go, keep));
  }
  function gamesCard() {
    const list = upcoming(comps), live = changed.filter((c) => c.action !== "keep" && (c.to_date ?? c.workout_date) >= today() && !started.has(c.module_id)), lost = live.filter((c) => !c.competition_id), made = live.filter((c) => c.competition_id);
    const who = athlete.team ? h("select", {}, options([["one", `Just ${first}`], ["team", `Everyone on ${athlete.team}`]], "one")) : null;
    return h("section", { class: "card" }, h("h3", {}, "Games and events"),
      lost.length ? h("div", { class: "ar-lost" }, h("p", {}, `A date came off the calendar. ${count(lost.length)} changed for it can go back to the original plan.`), small("Put back", () => undo(lost))) : null,
      list.length ? h("div", { class: "ev-list" }, list.map((e) => eventRow(e, { from: e.team ? `all of ${e.team}` : e.source === "athlete" ? `reported by ${first}` : null, remove: () => removeEvent({ title: e.title, competition_id: e.id, on_date: e.starts_on }) }))) : h("p", { class: "empty" }, `No dates yet. ${first} can add them from the Schedule tab too.`),
      made.length ? h("details", { class: "ar-made" }, h("summary", {}, `${count(made.length)} changed for games`), h("div", { class: "ar-list" }, made.map((c) => h("div", { class: "ar-row" }, h("span", { class: "ar-text" }, h("b", {}, c.title), h("small", {}, `${fmt(c.workout_date)}${c.action === "rest" ? ", taken off" : c.action === "light" ? ", lighter" : `, moved to ${fmt(c.to_date)}`}`)), small("Undo", () => undo([c]), "secondary", `Undo the change to ${c.title}`))))) : null,
      h("details", { class: "ar-made" }, h("summary", {}, "Add a date"), eventForm({ day, extra: who ? field("Who it's for", who) : null, save: async (v) => {
        ok(await sb.from("competitions").insert({ ...v, ...(who?.value === "team" ? { team: athlete.team } : { athlete_id: id }), source: "coach", created_by: me }).select("id").single());
        day = v.starts_on; month = day.slice(0, 7); toast("Date added."); await refresh();
      } })));
  }
  const yearCard = () => { // loads its list of programs the first time it's opened
    const slot = h("div", { class: "yr-slot" });
    return h("details", { class: "card", ontoggle: async (e) => { if (!e.target.open || slot.firstChild) return; try { full ??= await loadTemplates(); slot.replaceChildren(yearBuilder({ templates: full, people: [{ id, name: first }], who: first, onDone: async (d) => { day = d; month = d.slice(0, 7); await refresh(); } })); } catch (x) { slot.replaceChildren(h("p", { class: "empty" }, x.message)); } } }, h("summary", {}, "Build a full year"), slot);
  };
  let chosen = "";
  function draw() {
    const pick = h("select", { required: true, onchange: (e) => { chosen = e.target.value; } }, options([["", "Choose a program"], ...templates.map((t) => [t.id, t.title])], chosen)), start = dateField("First day", day);
    const drafts = programs.filter((p) => !p.is_published && p.program_modules.length);
    el.replaceChildren(...[aroundCard(), grid(), dayPanel(), gamesCard(),
      h("section", { class: "card" }, h("h3", {}, "Programs on this calendar"), programs.length ? h("div", { class: "list" }, onCalendar()) : h("p", { class: "empty" }, "None yet. Add one below."),
        drafts.length > 1 ? h("div", { class: "actions" }, small(`Publish all ${drafts.length} drafts`, async () => { ok(await sb.from("programs").update({ is_published: true }).in("id", drafts.map((p) => p.id)).select("id")); toast(`Published. ${first} can see them now.`); await refresh(); }, "")) : null),
      h("form", { class: "card", onsubmit: act(() => addProgram(pick.value, start.value())) }, h("h3", {}, "Add a program"),
        templates.length ? [h("div", { class: "grid2" }, field("Program", pick), start.el), h("button", { class: "btn", type: "submit" }, "Add to calendar")] : h("p", { class: "empty" }, "Write a program in the Programs tab first, then add it here.")), yearCard()].filter(Boolean));
  }
  await refresh();
  return el;
}
