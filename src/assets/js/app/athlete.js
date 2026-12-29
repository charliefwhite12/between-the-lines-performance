// What an athlete sees: a home screen, the workout itself, schedule, progress, the chat with Charlie and their profile. Parents get the same screens, read-only.
// The look comes from the phone on the public site (assets/css/athlete.css).
import { sb, ok, h, field, options, toast, act, today, addDays, fmt, sessionDate, kindName, labels } from "./lib.js?v=4";
import { chat } from "./chat.js?v=8";
import { suggestWeight } from "./weights.js?v=4";
import { allRows, isLift, liftGraphs } from "./progress.js?v=4";
import { playVideo, chooseSwap, exercisesById, savedSwaps, rememberSwaps, swapNote, youtubeLink, library } from "./swap.js?v=8";
import { nextSet, howTo } from "./order.js?v=1";
import { warmupCard, warmupName } from "./warmup.js?v=1";
import { profileTab } from "./profile.js?v=1";

// ---------- Small helpers ----------
const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>', down: '<path d="M5 9l7 7 7-7"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  play: '<path d="M8.5 5.8v12.4L18.5 12z" fill="currentColor" stroke="none"/>', swap: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>', guide: '<path d="M5 4.5h10.5A3.5 3.5 0 0119 8v11.5H8.5A3.5 3.5 0 015 16z"/><path d="M9 9h6M9 13h4"/>',
  today: '<path d="M4 9v6M7 6.5v11M17 6.5v11M20 9v6M7 12h10"/>', schedule: '<rect x="4" y="5.5" width="16" height="14.5" rx="3"/><path d="M4 10.5h16M8.5 3.5v4M15.5 3.5v4"/>',
  flame: '<defs><linearGradient id="axfl-b" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#b3200c"/><stop offset=".6" stop-color="#ff4d12"/><stop offset="1" stop-color="#ff7a1a" stop-opacity="0"/></linearGradient><linearGradient id="axfl-o" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#e8340c"/><stop offset=".5" stop-color="#ff7a1a"/><stop offset="1" stop-color="#ffb347" stop-opacity=".75"/></linearGradient><linearGradient id="axfl-m" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ff9a1f"/><stop offset="1" stop-color="#ffe066"/></linearGradient><radialGradient id="axfl-c" cx=".5" cy=".75" r=".7"><stop offset="0" stop-color="#fffbe6"/><stop offset="1" stop-color="#ffe27a"/></radialGradient></defs><path class="fl-b" d="M10.5 1.8c1.7 2.7 1.2 4.9 2.8 7 1-1.3 1.3-3 1-4.7 2.7 2.1 4.6 5.3 4.4 8.8A6.7 6.7 0 0 1 12 19.6a6.6 6.6 0 0 1-6.6-6.3c-.1-3.2 1.7-5.7 3.4-7.5.4-1.5.9-2.9 1.7-4z" fill="url(#axfl-b)" stroke="none" opacity=".85"/><path class="fl-o" d="M12 2.5c.9 3.2 3.4 4.9 5 7.6 1.5 2.5 1.7 5.6.3 8.1A6.6 6.6 0 0 1 12 22a6.6 6.6 0 0 1-5.6-3.1c-1.5-2.4-1.3-5.4.3-7.7.5 1.4 1.3 2.3 2.4 2.8-.6-3.6.8-6.9 2.9-11.5z" fill="url(#axfl-o)" stroke="none"/><path class="fl-m" d="M12.3 8c.5 2.2 2.4 3.6 3.3 5.4.9 1.9.7 4.1-.6 5.6A4.3 4.3 0 0 1 12 20.5a4.3 4.3 0 0 1-3.4-1.6c-1-1.4-1-3.3-.1-4.8.4.9 1 1.4 1.8 1.6-.3-2.6.6-4.9 2-7.7z" fill="url(#axfl-m)" stroke="none"/><path class="fl-c" d="M12.2 13.5c.4 1.3 1.6 2.1 1.9 3.3.3 1.3-.5 2.7-2.1 2.7s-2.4-1.2-2.1-2.5c.3-1.3 1.6-2 2.3-3.5z" fill="url(#axfl-c)" stroke="none"/><circle class="fl-s" cx="15.5" cy="6.5" r=".8" fill="#ffd36b" stroke="none"/><circle class="fl-s fl-s2" cx="8.6" cy="8.5" r=".6" fill="#ff9a3d" stroke="none"/>',
  profile: '<circle cx="12" cy="8.2" r="3.7"/><path d="M4.8 20c.7-3.9 3.5-5.9 7.2-5.9s6.5 2 7.2 5.9"/>',
  progress: '<path d="M5 19v-6M10 19V9M15 19v-8M20 19V5"/>', feedback: '<path d="M5 5h14a1.5 1.5 0 011.5 1.5v9A1.5 1.5 0 0119 17h-7l-4.5 3.5V17H5a1.5 1.5 0 01-1.5-1.5v-9A1.5 1.5 0 015 5z"/>',
};
const icon = (name) => {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="ax-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return t.content.firstChild;
};
const iconBtn = (name, label, onclick, cls = "ax-round") => h("button", { type: "button", class: cls, "aria-label": label, onclick }, icon(name));
const nothing = (title, text) => h("section", { class: "ax-panel ax-empty" }, h("h3", {}, title), text ? h("p", {}, text) : null);
const ring = () => {
  const n = h("b", {}, "0"), of = h("span", {}), el = h("div", { class: "ax-ring", role: "img" }, h("span", {}, n, of));
  return { el, set(a, b, what) { el.style.setProperty("--p", b ? (a / b) * 100 : 0); el.classList.toggle("full", b > 0 && a >= b); n.textContent = a; of.textContent = `/${b}`; el.setAttribute("aria-label", `${a} of ${b} ${what}`); } };
};
const kindLabel = (s) => (s.program && s.kind === "off" ? "Recovery" : kindName(s.kind));
const mondayOf = (iso) => addDays(iso, -((new Date(iso).getUTCDay() + 6) % 7));
const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

// Same job as Object.groupBy, which older iPhones don't have.
const group = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return [...m]; };

// ---------- Turning the coach's plan into plain words ----------
// "RPE 8" is coach shorthand, so athletes read it as how many reps to leave.
export function chips(load) {
  return (load ?? "").split(",").map((x) => x.trim()).filter(Boolean).map((part) => {
    const m = part.match(/^RPE\s*(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?$/i);
    if (!m) return part;
    const hard = Number(m[2] ?? m[1]), left = 10 - Number(m[1]);
    if (hard < 6) return null;
    if (left <= 0) return "All out";
    const lo = Math.max(0, Math.floor(10 - hard)), hi = Math.ceil(left);
    return `Leave ${lo === hi ? hi : `${lo}-${hi}`} in the tank`;
  }).filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1));
}
const AREA = { Chest: "Chest", "Upper chest": "Chest", Lats: "Back", "Upper back": "Back", Back: "Back", Traps: "Traps", Shoulders: "Shoulders", "Rear shoulders": "Shoulders", "Rotator cuff": "Shoulders", Triceps: "Arms", Biceps: "Arms", Forearms: "Arms", Grip: "Arms", Quads: "Legs", Glutes: "Legs", Hamstrings: "Legs", Calves: "Calves", Adductors: "Legs" };
const KIND_OF_WORK = { core: "Core", mobility: "Mobility", recovery: "Recovery", conditioning: "Cardio", power: "Power", speed: "Speed", agility: "Footwork", skill: "Skill" };
export function blockName(rows, kind) {
  const cats = [...new Set(rows.map((r) => r.exercises?.category))];
  if (cats.length === 1 && KIND_OF_WORK[cats[0]]) return KIND_OF_WORK[cats[0]];
  if (kind === "field") return "Drills";
  if (cats.every((c) => c === "mobility" || c === "recovery" || c === "core")) return "Mobility";
  if (rows.some((r) => r.rest_seconds >= 120)) return "Strength";
  const areas = [...new Set(rows.map((r) => AREA[r.exercises?.primary_muscles?.[0]]).filter(Boolean))];
  return areas.length === 1 ? areas[0] : areas.length === 2 ? `${areas[0]} and ${areas[1].toLowerCase()}` : "Accessory";
}
const isTimed = (r) => /\b(sec|s|min|yd|yard|yards|m|meters?|miles?)\b/i.test(r.reps ?? "");
const repsText = (r) => (r.reps ?? "").replace(/\s*\/\s*(side|leg|arm)\b/gi, " per $1"); // "8 / leg" reads as "8 per leg"
// Sets, reps and effort as one plain line: "4 × 6, leave 2 in the tank".
const doseLine = (r) => [r.sets ? `${r.sets}\u00a0×\u00a0${repsText(r)}`.trim() : repsText(r), ...chips(r.load).map((c) => c.replace(/^(Leave|All out)/, (x) => x.toLowerCase())), r.tempo ? `tempo ${r.tempo}` : null].filter(Boolean).join(", ");
const targetReps = (r) => (isTimed(r) ? null : Number((r.reps ?? "").match(/^\s*(\d+)/)?.[1]) || null);
// "lb" when the exercise is loaded, "BW" when weight is extra (pull-ups), nothing when it never takes weight (planks, bikes).
const weightKind = (e = {}) => {
  if (["conditioning", "mobility", "recovery"].includes(e.category) || !e.equipment?.length) return null;
  return /barbell|dumbbell|kettlebell|cable|machine|trap bar|landmine|sled|medicine|slam/i.test(e.equipment.join(" ")) ? "lb" : "BW";
};
// Rough length: about 45 seconds a set, double for each side, plus the planned rest.
export const minutes = (rows) => Math.max(5, Math.round(rows.reduce((t, r) => {
  const min = Number((r.reps ?? "").match(/(\d+)\s*min/)?.[1]);
  return t + (r.sets ?? 1) * ((min ? min * 60 : 45 * (/\/ ?(side|leg|arm)/.test(r.reps ?? "") ? 2 : 1)) + (r.rest_seconds ?? 0));
}, 0) / 300) * 5);

// ---------- Form guide: video, steps and cues for one exercise ----------
function formGuide(e, name) {
  const list = (x) => (x ?? []).filter(Boolean), steps = (e?.instructions ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
  const id = e?.video_url?.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)?.[1];
  const ext = (href, text) => h("a", { href, target: "_blank", rel: "noopener" }, text);
  // The demo plays right away at the top, with the cues and steps underneath. With no saved video, a link searches YouTube.
  const video = id ? h("div", { class: "ax-video ax-video-live" }, h("iframe", { src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1&modestbranding=1`, title: `${name} demo`, allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin" }))
    : h("a", { class: "ax-yt", href: youtubeLink(e, name), target: "_blank", rel: "noopener" }, icon("play"), "Find a demo on YouTube");
  const sheet = h("dialog", { class: "ax-sheet", "aria-label": `${name} video and form`, onclose: () => sheet.remove(), onclick: (ev) => { if (ev.target === sheet) sheet.close(); } },
    h("div", { class: "ax-sheet-in" },
      h("header", {}, h("div", {}, h("small", {}, "Video and form"), h("h2", {}, name)), iconBtn("close", "Close", () => sheet.close())),
      video,
      e.purpose ? h("p", { class: "ax-why" }, e.purpose) : null,
      list(e.coaching_cues).length ? h("ul", { class: "ax-cues", "aria-label": "Key cues" }, list(e.coaching_cues).map((x) => h("li", {}, x))) : null,
      steps.length ? h("ol", { class: "ax-steps" }, steps.map((x) => h("li", {}, x))) : null,
      list(e.common_mistakes).length ? [h("h3", {}, "Watch out for"), h("ul", { class: "ax-avoid" }, list(e.common_mistakes).map((x) => h("li", {}, x)))] : null,
      e.easier || e.harder ? h("dl", { class: "ax-scale" }, e.easier ? h("div", {}, h("dt", {}, "Make it easier"), h("dd", {}, e.easier)) : null, e.harder ? h("div", {}, h("dt", {}, "Make it harder"), h("dd", {}, e.harder)) : null) : null,
      e.video_url || e.source_url ? h("p", { class: "ax-src" }, e.video_url ? ext(e.video_url, "Open the video on YouTube") : null, e.source_url ? ext(e.source_url, `Read more at ${e.source_name ?? "the source"}`) : null) : null));
  document.body.append(sheet);
  sheet.showModal();
}
// A set row only counts as done once it's checked off. Typed numbers are saved straight away as a draft (completed false).
const isDone = (l) => !!l && l.completed !== false;
const hasGuide = (e) => !!(e && (e.instructions || e.coaching_cues?.length || e.purpose));

const EX_COLS = "id, name, category, level, equipment, primary_muscles, video_url, coaching_cues, instructions, purpose, common_mistakes, easier, harder, source_name, source_url";

export async function athleteApp(root, { athlete, readOnly, signOut }) {
  const me = athlete.id, first = (athlete.full_name ?? "").trim().split(/\s+/)[0];
  document.body.classList.add("ax");
  const screen = h("div", { class: "ax-screen" }), phone = h("div", { class: "ax-phone" }, screen);
  root.replaceChildren(phone);
  screen.append(h("p", { class: "ax-loading" }, "Loading your training"));
  const top = () => { screen.scrollTop = 0; window.scrollTo(0, 0); };

  let programs, events, modules, progress, sessions;
  const loadEvents = async () => (events = ok(await sb.from("schedule_events").select("*").eq("athlete_id", me).gte("on_date", addDays(today(), -365)).order("on_date")));
  [programs] = await Promise.all([
    sb.from("programs").select("*").eq("athlete_id", me).order("starts_on", { ascending: false }).then(ok),
    loadEvents(),
  ]);
  modules = programs.length ? ok(await sb.from("program_modules").select("*").in("program_id", programs.map((p) => p.id)).order("week").order("day").order("position")) : [];
  progress = new Map(ok(await sb.from("module_progress").select("*").eq("user_id", me)).map((p) => [p.module_id, p]));
  sessions = modules.map((m) => { const program = programs.find((p) => p.id === m.program_id); return { ...m, program, date: sessionDate(program, m) }; }).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.position - b.position));
  const done = (s) => !!progress.get(s.id)?.completed_at;
  // Swaps, notes and the warm-up share one saved record per workout, so each change is added to the newest copy.
  let saving = Promise.resolve();
  const saveData = (s, patch) => {
    const data = { ...(progress.get(s.id)?.data ?? {}), ...patch };
    progress.set(s.id, { ...(progress.get(s.id) ?? { user_id: me, module_id: s.id }), data });
    if (!readOnly) saving = saving.then(() => sb.from("module_progress").upsert({ user_id: me, module_id: s.id, data: progress.get(s.id).data }).then(ok)).catch(() => {});
    return saving;
  };
  const plans = new Map(); // workouts already opened, so going back and forth is instant
  const plan = (s) => { if (!plans.has(s.id)) plans.set(s.id, sb.from("module_exercises").select(`*, exercises(${EX_COLS})`).eq("module_id", s.id).order("position").then(ok).catch((e) => { plans.delete(s.id); throw e; })); return plans.get(s.id); };

  let tab = "today", picked = today(), calDay = today(), month = calDay.slice(0, 7), leave = null;
  const TABS = [["today", "Today"], ["schedule", "Schedule"], ["progress", "Progress"], ["feedback", "Chat"], ["profile", "Profile"]];
  // How many messages from Charlie haven't been opened yet, shown on the Chat button.
  const dot = h("i", { class: "ax-dot", hidden: true }), bellDot = h("i", { class: "ax-dot" });
  // A workout has no Chat button, so a red-badged one appears there only while a reply is waiting. Sets are saved on the way out.
  const bell = iconBtn("feedback", "Open chat", () => { bell.disabled = true; tab = "feedback"; history.back(); }, "ax-round ax-bell");
  bell.hidden = true; bell.append(bellDot);
  let asked = 0; // only the latest answer counts, so a slow one can't bring a cleared badge back
  const countNew = async () => {
    if (readOnly) return;
    const turn = ++asked, { count, error } = await sb.from("coach_feedback").select("id", { count: "exact", head: true }).eq("athlete_id", me).neq("author_id", me).is("read_at", null);
    if (error || turn !== asked) return; // a dropped connection keeps the badge as it was
    for (const d of [dot, bellDot]) { d.textContent = count > 9 ? "9+" : count || ""; d.setAttribute("aria-label", `${count} new`); }
    dot.hidden = bell.hidden = !count; bell.setAttribute("aria-label", `Open chat, ${count} new`);
  };
  // Coach replies show up on any screen without a tap. The open chat does its own checking.
  const look = () => { if (!document.hidden && tab !== "feedback") countNew().catch(() => {}); };
  const lookTimer = setInterval(() => { if (phone.isConnected) look(); else { clearInterval(lookTimer); document.removeEventListener("visibilitychange", look); } }, 10000);
  document.addEventListener("visibilitychange", look);
  // One bottom menu stays on screen while the tabs change, so its highlight glides across instead of jumping.
  // The old tab fades out toward the side you left, the new one slides in from the side you picked.
  const nav = h("nav", { class: "ax-nav", "aria-label": "Main" }, h("span", { class: "ax-nav-pill", "aria-hidden": "true" }), TABS.map(([id, name]) => h("button", { type: "button", "data-tab": id, onclick: () => { calDay = today(); month = calDay.slice(0, 7); go(id); } }, icon(id), h("span", {}, name), id === "feedback" ? dot : null)));
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let turn = 0;
  async function go(t) {
    const from = TABS.findIndex(([id]) => id === tab), to = TABS.findIndex(([id]) => id === t), dir = Math.sign(to - from), mine = ++turn;
    tab = t; leave = null; bell.disabled = false; document.body.classList.remove("ax-live");
    nav.style.setProperty("--tab", to);
    for (const b of nav.querySelectorAll("button")) { if (b.dataset.tab === t) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
    countNew().catch(() => {});
    let ready = false;
    const work = Promise.resolve().then(() => ({ today: todayTab, schedule: scheduleTab, progress: progressTab, feedback: feedbackTab, profile: profileScreen }[t]())).then((x) => [x].flat().filter(Boolean));
    work.then(() => { ready = true; }, () => { ready = true; });
    const old = nav.parentNode === screen ? screen.querySelector(":scope > .ax-body") : null;
    if (old && !still()) { old.style.setProperty("--dir", dir); old.classList.add("ax-leave"); await new Promise((r) => setTimeout(r, 170)); }
    if (mine !== turn) return; // a newer tap won
    const body = h("div", { class: "ax-body ax-tab", style: `--dir:${dir}` }, ready ? null : h("p", { class: "ax-loading" }, "Loading"));
    screen.classList.toggle("ax-fixed", t === "feedback");
    if (old) old.replaceWith(body); else screen.replaceChildren(body, nav);
    top();
    try { const kids = await work; if (mine === turn) body.replaceChildren(...kids); }
    catch (e) { if (mine === turn) body.replaceChildren(nothing("That didn't load", e.message), h("button", { type: "button", class: "ax-cta", onclick: () => go(t) }, "Try again")); }
  }
  // The phone's own back button closes a workout instead of leaving the app.
  addEventListener("popstate", () => { if (phone.isConnected && leave) leave(); });

  // ---------- Today ----------
  const dayItems = (d) => [...sessions.filter((s) => s.date === d), ...events.filter((e) => e.on_date === d)];
  function weekStrip(onpick) {
    const start = mondayOf(picked), days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const shift = (n) => { picked = addDays(start, n); if (mondayOf(today()) === picked) picked = today(); onpick(); };
    return h("section", { class: "ax-panel ax-week", "aria-label": "Pick a day" },
      h("div", { class: "ax-week-top" }, iconBtn("back", "Week before", () => shift(-7)), h("b", {}, start === mondayOf(today()) ? "This week" : `Week of ${fmt(start, { month: "short", day: "numeric" })}`), iconBtn("next", "Week after", () => shift(7))),
      h("div", { class: "ax-days" }, days.map((d) => {
        const items = dayItems(d), work = items.filter((x) => x.program), finished = work.length && work.every(done);
        return h("button", { type: "button", class: `ax-day${d === today() ? " now" : ""}${finished ? " fin" : ""}`, "aria-pressed": String(d === picked), "aria-label": `${fmt(d, { weekday: "long", month: "long", day: "numeric" })}${items.length ? `, ${items.map((x) => x.title).join(", ")}` : ", nothing planned"}${finished ? ", finished" : ""}`, onclick: () => { picked = d; onpick(); } },
          h("small", {}, fmt(d, { weekday: "narrow" })), h("b", {}, String(Number(d.slice(8)))), h("i", { class: items.length ? `k-${items[0].kind}` : "" }));
      })));
  }
  function todayTab() {
    const strip = h("div", {}), spot = h("div", { class: "ax-stack" });
    const draw = () => {
      const focus = strip.contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
      strip.replaceChildren(weekStrip(draw));
      if (focus) [...strip.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === focus)?.focus();
      const items = dayItems(picked);
      spot.replaceChildren(...(items.length ? items.map((x) => (x.program ? workoutCard(x) : eventCard(x))) : [restCard()]));
    };
    draw();
    return [
      h("header", { class: "ax-hello" }, h("p", {}, fmt(today(), { weekday: "long", month: "long", day: "numeric" })), h("h1", {}, readOnly ? `${first || "Your athlete"}'s training` : first ? `Let's work, ${first}` : "Let's work")),
      strip, spot,
      board(),
    ];
  }
  // The season as a run down the field: the flame moves along the line with every finished workout. Under it, the weight moved this week.
  const HEAVY = [[25000, "a school bus"], [13000, "an elephant"], [5000, "a pickup truck"], [1000, "a grand piano"], [600, "a grizzly bear"]];
  const EACH = [[45, (n) => `Same as ${n} plates of 45 lb`], [16, (n) => `Same as ${n} bowling balls`], [70, (n) => `Same as ${n} golden retrievers`], [250, (n) => `Same as ${n} NFL linemen`], [4000, (n) => `Same as ${n} cars`]];
  function funFacts(lb) {
    const like = HEAVY.find(([n]) => lb >= n), out = like ? [`More than ${like[1]}`] : [];
    for (const [w, say] of EACH) { const n = Math.floor(lb / w); if (n >= 2) out.push(say(n.toLocaleString())); }
    return out;
  }
  // Planned workouts finished in a row. Rest days, unfinished recovery days and a workout still to do today don't break it.
  function streak() {
    let n = 0;
    for (const s of sessions.filter((x) => x.date <= today() || done(x)).reverse()) {
      if (done(s)) n++; else if (s.date !== today() && s.kind !== "off") break;
    }
    return n;
  }
  function streakWords() {
    const n = streak(), due = sessions.some((s) => s.date === today() && s.kind !== "off" && !done(s));
    const [title, text] = n ? [`${n}-workout streak`, due && !readOnly ? `Finish today's workout to make it ${n + 1}.` : "Rest days don't break it."]
      : readOnly ? ["No streak yet", "It starts with the next finished workout."] : ["Start a streak", "Finish your next workout to get it going."];
    return { n, title, text };
  }
  function board() {
    const now = sessions.filter((s) => s.date <= today()).at(-1) ?? sessions[0];
    if (!now) return null;
    const mine = sessions.filter((s) => s.program.id === now.program.id), start = mondayOf(mine[0].date), weekOf = (d) => Math.round((Date.parse(mondayOf(d)) - Date.parse(start)) / 6048e5);
    const total = weekOf(mine.at(-1).date) + 1, week = Math.min(total, Math.max(1, weekOf(today()) + 1));
    const finished = mine.filter(done).length, lifted = h("div", { class: "ax-moved", hidden: true }), run = streakWords();
    const flame = h("span", { class: `ax-flame${run.n ? "" : " cold"}` }, icon("flame"));
    const track = h("div", { class: "ax-track", role: "img", style: `--at:${(finished / mine.length).toFixed(4)};--heat:${Math.min(1, run.n / 8).toFixed(2)}`, "aria-label": `${finished} of ${mine.length} workouts finished, week ${week} of ${total}` }, h("i", { class: "ax-rail" }, h("i", {})), flame);
    (async () => {
      const logs = ok(await sb.from("workout_logs").select("load_lbs, reps").eq("user_id", me).eq("completed", true).gte("performed_on", mondayOf(today())).gt("load_lbs", 0).limit(1000)); // only checked-off sets, not numbers still being typed
      const lb = Math.round(logs.reduce((t, l) => t + Number(l.load_lbs) * Number(l.reps ?? 0), 0));
      if (!lb) return;
      lifted.hidden = false;
      const facts = funFacts(lb), fact = h("small", { class: "ax-fact" }, facts[0] ?? "");
      lifted.replaceChildren(h("b", {}, lb.toLocaleString()), h("span", {}, "pounds lifted this week", facts.length ? fact : null));
      if (facts.length > 1) {
        let i = 0;
        const t = setInterval(() => {
          if (!fact.isConnected) return clearInterval(t);
          i = (i + 1) % facts.length;
          fact.classList.add("ax-fact-out"); // fade the old fact away, then bring the next one in
          setTimeout(() => { fact.textContent = facts[i]; fact.classList.remove("ax-fact-out"); }, 450);
        }, 5000);
      }
    })().catch(() => {});
    return h("section", { class: "ax-season" }, h("h2", {}, finished === mine.length ? "You showed up for all of it" : run.title), h("p", {}, run.text), track,
      h("p", { class: "ax-season-foot" }, h("span", {}, `Week ${week} of ${total}`), h("span", {}, h("b", {}, String(finished)), ` of ${mine.length} done`)), lifted);
  }
  function restCard() {
    const next = sessions.find((s) => s.date > picked);
    if (!programs.length) return nothing("Your program is on its way", "It shows up here as soon as Charlie publishes it.");
    return h("section", { class: "ax-panel ax-empty" }, h("h3", {}, sessions.length && picked < sessions[0].date ? "Not started yet" : "Rest day"), h("p", {}, next ? "Nothing planned. Here's what comes next." : "Nothing else is planned yet."), next ? row(next) : null);
  }
  // How soon a day is, in words: "today", "tomorrow", "in 4 days".
  const soon = (d) => { const n = Math.round((Date.parse(d) - Date.parse(today())) / 864e5); return n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`; };
  // The same for a workout that isn't finished. A late one still counts toward the streak once it's done.
  const dueWords = (s) => {
    if (done(s) || s.kind === "off") return null;
    const late = Math.round((Date.parse(today()) - Date.parse(s.date)) / 864e5);
    return late > 0 ? `${late} day${late === 1 ? "" : "s"} late, still counts` : `Due ${soon(s.date)}`;
  };
  const eventCard = (e) => h("section", { class: `ax-panel ax-event k-${e.kind}` }, h("small", {}, `${e.label ?? kindName(e.kind)}${e.on_date >= today() ? ` ${soon(e.on_date)}` : ""}`), h("h3", {}, e.title));
  // The big card: what today's workout is, how far along it is, and one button to start.
  function workoutCard(s) {
    const r = ring(), facts = h("p", { class: "ax-facts" }), go1 = h("button", { type: "button", class: "ax-cta", onclick: () => openSession(s) }, readOnly || done(s) ? "View workout" : "Start workout");
    r.el.hidden = true;
    (async () => {
      const rows = await plan(s), logs = rows.length ? ok(await sb.from("workout_logs").select("module_exercise_id, set_number, completed").eq("user_id", me).in("module_exercise_id", rows.map((x) => x.id))) : [];
      const n = rows.filter((x) => logs.filter((l) => l.module_exercise_id === x.id && isDone(l)).length >= (x.sets ?? 1)).length;
      r.set(n, rows.length, "exercises done"); r.el.hidden = !rows.length;
      if (n && !readOnly && !done(s)) go1.textContent = "Keep going";
      const warm = warmupName(s, rows), count = `${rows.length} exercise${rows.length === 1 ? "" : "s"}`;
facts.replaceChildren(...(rows.length ? [warm ? h("span", {}, warm) : null, h("span", {}, `${count}, about ${minutes(rows) + (warm ? 5 : 0)} minutes`)].filter(Boolean) : []));
    })().catch(() => { facts.textContent = "Couldn't load the exercises. Open the workout to try again."; });
    return h("section", { class: "ax-panel ax-hero" }, h("div", { class: "ax-head" }, h("div", {}, h("small", {}, dueWords(s) ? h("b", { class: "mark" }, dueWords(s)) : null, `Week ${s.week}, day ${s.day}${done(s) ? ", finished" : ""}`), h("h2", {}, s.title)), r.el), facts, go1);
  }
  const row = (s) => h("button", { type: "button", class: "ax-row", onclick: () => openSession(s) }, h("i", { class: `k-${s.kind}` }), h("span", {}, h("b", {}, s.title), h("small", {}, fmt(s.date))), done(s) ? h("em", { class: "ax-ok" }, icon("check"), h("span", { class: "sr-only" }, "Finished")) : icon("next"));

  // ---------- Schedule ----------
  // A month at a glance. Tapping a day lists what's on it underneath.
  function scheduleTab() {
    const cal = h("section", { class: "ax-panel ax-cal", "aria-label": "Calendar" }), list = h("section", { class: "ax-plan", "aria-live": "polite" });
    const label = (x) => (x.program ? kindLabel(x) : x.label ?? kindName(x.kind));
    const finishedDay = (items) => { const w = items.filter((x) => x.program); return w.length > 0 && w.every(done); };
    const show = (m) => { // a new month opens on today, or on its first day with something planned
      month = m;
      calDay = m === today().slice(0, 7) ? today() : [...sessions.map((s) => s.date), ...events.map((e) => e.on_date)].filter((d) => d.slice(0, 7) === m).sort()[0] ?? `${m}-01`;
      draw();
    };
    const step = (n) => { const d = new Date(`${month}-15`); d.setUTCMonth(d.getUTCMonth() + n); show(d.toISOString().slice(0, 7)); };
    const pick = (d) => { calDay = d; month = d.slice(0, 7); draw(); cal.querySelector(`[data-day="${d}"]`)?.focus({ preventScroll: true }); };
    const title = h("b", { "aria-live": "polite" }), grid = h("div", { class: "ax-month" }), key = h("p", { class: "ax-key" });
    cal.append(h("div", { class: "ax-cal-top" }, iconBtn("back", "Month before", () => step(-1)), title, iconBtn("next", "Month after", () => step(1))), grid, key);
    const cell = (d) => {
      const items = dayItems(d), fin = finishedDay(items), marks = fin ? items.filter((x) => !x.program) : items;
      return h("button", { type: "button", "data-day": d, class: `ax-cell${d.slice(0, 7) === month ? "" : " out"}${d === today() ? " now" : ""}${fin ? " fin" : ""}`, "aria-pressed": String(d === calDay), "aria-label": `${fmt(d, { weekday: "long", month: "long", day: "numeric" })}${d === today() ? ", today" : ""}, ${items.length ? items.map((x) => x.title).join(", ") : "nothing planned"}${fin ? ", finished" : ""}`, onclick: () => pick(d) },
        h("b", {}, String(Number(d.slice(8)))), h("span", {}, fin ? icon("check") : null, marks.slice(0, 3).map((x) => h("i", { class: `k-${x.kind}` }))));
    };
    const entry = (x) => {
      const inside = [h("i", { class: `k-${x.kind}` }), h("span", {}, h("b", {}, x.title), h("small", {}, `${label(x)}${x.program && done(x) ? ", finished" : ""}`))];
      return x.program ? h("button", { type: "button", class: "ax-row", onclick: () => openSession(x) }, inside, icon("next")) : h("div", { class: "ax-row" }, inside);
    };
    function draw() {
      const start = mondayOf(`${month}-01`), days = Array.from({ length: 42 }, (_, i) => addDays(start, i)).filter((d, i, all) => all[i - (i % 7)].slice(0, 7) <= month);
      title.textContent = fmt(`${month}-01`, { month: "long", year: "numeric" });
      grid.replaceChildren(...["M", "T", "W", "T", "F", "S", "S"].map((d) => h("small", { "aria-hidden": "true" }, d)), ...days.map(cell));
      const kinds = new Map(days.flatMap(dayItems).map((x) => [x.kind, label(x)]));
      key.hidden = kinds.size < 2; key.replaceChildren(...[...kinds].map(([k, name]) => h("span", {}, h("i", { class: `k-${k}` }), name)));
      const items = dayItems(calDay);
      list.replaceChildren(h("h3", {}, fmt(calDay, { weekday: "long", month: "long", day: "numeric" })), ...(items.length ? items.map(entry) : [h("p", {}, sessions.length || events.length ? "Nothing planned." : "Workouts and game days show up here.")]));
    }
    draw();
    // Where games, tournaments and showcases get reported. A change reloads the calendar in place.
    const dates = h("div", { class: "ax-dates" });
    const report = async () => {
      const { reportDates } = await import("./dates-report.js?v=1");
      dates.replaceChildren(...[reportDates({ athlete, readOnly, events, onChange: async () => { await loadEvents(); draw(); await report(); } })].filter(Boolean));
    };
    report().catch(() => {});
    return [h("header", { class: "ax-hello" }, h("h1", {}, "Schedule")), cal, list, dates];
  }

  // ---------- Workout ----------
  async function openSession(s) {
    screen.replaceChildren(h("p", { class: "ax-loading" }, "Loading your workout"));
    top();
    // Swaps the athlete made in this workout: planned exercise row -> exercise done instead.
    const swaps = savedSwaps(s.id, progress.get(s.id)?.data?.swaps);
    let rows, logs, past, swapped, mine;
    // Earlier weights for these exercises, newest first, whether they were planned or swapped in.
    const earlier = async (list) => {
      const read = (col, values) => sb.from("workout_logs").select("id, module_exercise_id, exercise_id, performed_on, set_number, load_lbs, reps, rpe, prescribed, notes, completed").eq("user_id", me).eq("completed", true).gt("load_lbs", 0).in(col, [...new Set(values)]).order("performed_on", { ascending: false }).order("id").limit(1000).then(ok);
      const found = (await Promise.all([read("exercise_id", list.map((e) => e.id)), read("notes", list.map(swapNote))])).flat();
      return [...new Map(found.map((l) => [l.id, l])).values()].filter((l) => !mine.has(l.module_exercise_id)).sort((a, b) => (a.performed_on < b.performed_on ? 1 : a.performed_on > b.performed_on ? -1 : 0));
    };
    try {
      rows = await plan(s);
      for (const id of Object.keys(swaps)) if (!rows.some((r) => r.id === id)) delete swaps[id];
      mine = new Set(rows.map((r) => r.id));
      swapped = await exercisesById(Object.values(swaps)).catch(() => new Map());
      [logs, past] = rows.length ? await Promise.all([
        sb.from("workout_logs").select("*").eq("user_id", me).in("module_exercise_id", rows.map((r) => r.id)).then(ok),
        earlier([...rows.map((r) => ({ id: r.exercise_id, name: r.exercises?.name })), ...swapped.values()]),
      ]) : [[], []];
    } catch (e) { toast(e.message, true); return go(tab); }

    const tag = labels(rows), total = ring(), items = [], pending = new Set();
    const blocks = group(rows, (r) => r.block).map(([, b]) => b), panels = [];
    let timer = null, closed = false;
    // Keeps the list of saved sets current, so redrawing an exercise after a swap shows what's already logged.
    const keep = (was, now) => { const i = logs.indexOf(was); if (i >= 0) logs.splice(i, 1); if (now) logs.push(now); };
    const saveSwaps = () => {
      rememberSwaps(s.id, swaps);
      if (!readOnly) saveData(s, { swaps: { ...swaps } });
    };

    // Rest countdown: starts by itself when a set is checked off. Runs on the clock, so locking the phone doesn't stop it.
    const restText = h("b", {}), restBar = h("i", {}), rest = h("div", { class: "ax-rest", hidden: true }, restBar, h("span", {}, "Rest"), restText,
      h("button", { type: "button", onclick: () => { timer.end += 15e3; timer.all += 15; sweep(); tick(); } }, "+15 sec"), h("button", { type: "button", onclick: () => stopRest() }, "Skip"));
    const stopRest = () => { clearInterval(timer?.id); timer = null; rest.hidden = true; };
    // The bar drains in one smooth move instead of jumping a step at a time.
    const sweep = () => {
      restBar.getAnimations?.().forEach((a) => a.cancel());
      const left = Math.max(0, timer.end - Date.now());
      restBar.animate?.([{ transform: `scaleX(${Math.min(1, left / (timer.all * 1e3))})` }, { transform: "scaleX(0)" }], { duration: left, fill: "forwards", easing: "linear" });
    };
    const tick = () => {
      if (!timer) return;
      const left = Math.ceil((timer.end - Date.now()) / 1000);
      if (left <= 0) { stopRest(); navigator.vibrate?.([120, 60, 120]); if (!closed) toast("Rest is up. Next set."); return; }
      restText.textContent = clock(left);
    };
    const startRest = (sec) => { stopRest(); if (!sec) return; timer = { end: Date.now() + sec * 1e3, all: sec, id: setInterval(tick, 250) }; rest.hidden = false; sweep(); tick(); };

    const finishBtn = h("button", { type: "button", class: "ax-cta quiet" }, done(s) ? "Save changes" : "Finish workout");
    // The bar at the bottom always holds the next set, so a whole workout can be logged with one thumb.
    const logs1 = !readOnly && !done(s), upText = h("small", {}), upName = h("b", {});
    const upBtn = h("button", { type: "button", class: "ax-next-set", onclick: () => follow() }, upName, upText);
    const logBtn = h("button", { type: "button", class: "ax-cta", onclick: act(async () => { const x = upNext(); if (!x) return; if (x.set.bare()) { follow(); x.set.ask(); } else await x.set.finish(); }) }, "Log set");
    const upBar = h("div", { class: "ax-up", hidden: true }, upBtn, logBtn);
    const early = h("button", { type: "button", class: "ax-act ax-early", hidden: true }, "Finish workout early");
    const upNext = () => { const at = nextSet(items.map((x) => ({ block: x.r.block, sets: x.sets.map((y) => isDone(y.log)) }))); return at ? { item: items[at[0]], set: items[at[0]].sets[at[1]], n: at[1] } : null; };
    const refresh = () => {
      const n = items.filter((x) => x.done()).length, up = logs1 ? upNext() : null;
      total.set(n, items.length, "exercises done"); finishBtn.classList.toggle("quiet", n < items.length);
      for (const x of items) for (const y of x.sets) { y.el.classList.toggle("next", y === up?.set); if (y === up?.set) y.el.setAttribute("aria-current", "step"); else y.el.removeAttribute("aria-current"); }
      for (const p of panels) { const mine = items.filter((x) => x.r.block === p.block), fin = mine.length > 0 && mine.every((x) => x.done()); p.el.classList.toggle("fin", fin); p.el.classList.toggle("now", !!up && up.item.r.block === p.block); p.state.replaceChildren(...(fin ? [icon("check"), h("span", { class: "sr-only" }, "Finished")] : [])); }
      upBar.hidden = early.hidden = !up; finishBtn.hidden = !!up;
      if (up) { upName.replaceChildren(up.item.tag ? h("em", {}, up.item.tag) : "", up.item.name); upText.textContent = `Set ${up.n + 1} of ${up.item.sets.length}${up.set.bare() ? "" : `, ${up.set.say()}`}`; logBtn.textContent = up.set.bare() ? "Add weight" : "Log set"; }
    };
    // Brings the next set into view, only as far as needed.
    const follow = () => { const up = upNext(); if (!up) return; up.item.open(true); up.set.el.scrollIntoView({ block: "nearest", behavior: still() ? "auto" : "smooth" }); };
    const advance = (from) => {
      const block = items.filter((x) => x.r.block === from.r.block);
      if (from.done() && block.length === 1) from.open(false);
      if (block.every((x) => x.done())) {
        block.forEach((x) => x.open(false));
        const next = upNext()?.item;
        if (next) items.filter((x) => x.r.block === next.r.block && !x.done()).forEach((x) => x.open(true));
      }
      follow();
    };

    const exercise = (r, i, at = items.length) => {
      const planned = { id: r.exercise_id, ...(r.exercises ?? {}) }, instead = swaps[r.id] ? swapped.get(swaps[r.id]) : null;
      const ex = instead ?? planned, name = ex.name ?? "Exercise", count = r.sets ?? 1, wk = weightKind(ex), goal = targetReps(r), timed = !goal;
      const before = past.filter((l) => isLift(l, ex)), lastDay = before[0]?.performed_on, last = before.filter((l) => l.performed_on === lastDay);
      const top1 = last.length ? last.reduce((a, b) => (Number(b.load_lbs) > Number(a.load_lbs) ? b : a)) : null;
      const aim = wk === "lb" && !done(s) ? suggestWeight({ reps: r.reps, load: r.load, now: today() }, before) : null;
      const alone = rows.filter((x) => x.block === r.block).length === 1; // supersets read D1 and D2, a lone exercise needs no number
      const item = { r, name, tag: alone ? null : tag[i], best: Math.max(0, ...before.map((l) => Number(l.load_lbs))), sets: [], done: () => item.sets.every((x) => isDone(x.log)), logs: () => item.sets.map((x) => x.log).filter(isDone) };
      const [plainNote, alt] = (r.notes ?? "").split(/Alternative exercise/i), altText = alt?.replace(/^[^:]*:\s*/, "").replace(/\.$/, ""), altWhen = alt?.match(/^\s*([^:]+):/)?.[1]?.trim();

      const setRow = (n) => {
        const st = { log: logs.find((l) => l.module_exercise_id === r.id && l.set_number === n) ?? null };
        const inp = (key, label, hint, attrs) => h("input", { type: "number", "aria-label": `${name}, set ${n}, ${label}`, placeholder: hint ?? "", readonly: readOnly, value: st.log?.[key] ?? "", onfocus: (e) => e.target.select(), ...attrs });
        const load = wk ? inp("load_lbs", wk === "BW" ? "added weight in pounds" : "weight in pounds", wk === "BW" ? "BW" : "–", { min: 0, max: 2000, step: 0.5, inputmode: "decimal" }) : null;
        const reps = goal ? inp("reps", "reps", String(goal), { min: 0, max: 200, step: 1, inputmode: "numeric" }) : null;
        const mark = h("button", { type: "button", class: "ax-check", "aria-label": `${name}, set ${n} done`, "aria-pressed": String(isDone(st.log)), disabled: readOnly }, icon("check"));
        const el = h("li", { class: isDone(st.log) ? "on" : "" }, h("span", { class: "ax-n" }, String(n)), load, reps ?? h("span", { class: "ax-goal" }, repsText(r)), mark);
        const val = (x) => (!x || x.value === "" ? null : Number(x.value));
        const paint = () => { el.classList.toggle("on", isDone(st.log)); mark.setAttribute("aria-pressed", String(isDone(st.log))); item.paint(); refresh(); };
        st.suggest = () => { // the last set, the suggested weight or the last workout, shown faintly and used if the athlete just taps the check
          if (wk !== "lb") return null;
          const prev = item.sets.slice(0, n - 1).map((x) => x.weight()).filter(Boolean).at(-1), then = Number(last.find((l) => l.set_number === n)?.load_lbs) || null;
          if (aim?.build) return n === count ? Math.max(aim.weight, prev ?? 0) : prev ?? then; // only the last set is the heavy one
          return prev ?? aim?.weight ?? then ?? (Number(top1?.load_lbs) || null);
        };
        st.weight = () => val(load);
        // A first time on a lift has no weight to suggest, so the bar asks for one. The check beside the set still saves it without.
        st.bare = () => wk === "lb" && val(load) === null && !st.suggest();
        st.ask = () => load.focus({ preventScroll: true });
        st.say = () => { // "45 lb × 8", as it will be saved
          const w = val(load) ?? (wk === "lb" ? st.suggest() : null), n = val(reps) ?? goal, how = !n || (n === goal && !/^\d+$/.test(r.reps.trim())) ? repsText(r) : String(n);
          return w ? `${w} lb × ${how}` : /^\d+$/.test(how) ? `${how} rep${how === "1" ? "" : "s"}` : how;
        };
        st.hint = () => { if (load && wk === "lb") load.placeholder = st.suggest() ?? "–"; };
        let queue = Promise.resolve();
        const run = (job) => { const p = (queue = queue.then(job).catch((e) => { toast(`Set ${n} of ${name} didn't save. ${e.message}`, true); st.failed = true; paint(); })); pending.add(p); p.finally(() => pending.delete(p)); return p; };
        const write = (completed = true) => run(async () => {
          st.failed = false;
          const values = { load_lbs: val(load), reps: val(reps), notes: swapNote(instead), completed };
          const was = st.log; // a past workout logged late keeps its own date, so it lands on the right day in the graphs
          st.log = ok(st.log ? await sb.from("workout_logs").update(values).eq("id", st.log.id).select().single()
            : await sb.from("workout_logs").insert({ user_id: me, module_exercise_id: r.id, set_number: n, performed_on: s.date < today() ? s.date : today(), ...values }).select().single());
          keep(was, st.log);
          paint();
        });
        const valid = () => [load, reps].every((x) => !x || x.reportValidity());
        st.finish = async (quiet) => {
          if (isDone(st.log) || !valid()) return;
          if (load && load.value === "" && st.suggest()) load.value = st.suggest();
          if (reps && reps.value === "") reps.value = goal;
          await write();
          if (!st.log || quiet) return;
          warm?.collapse(); // lifting has started
          startRest(items.every((x) => x.done()) ? 0 : r.rest_seconds);
          advance(item);
        };
        // Numbers typed but never checked off are kept as a draft right away, and count as done on the way out.
        st.flush = () => { if (!isDone(st.log) && (val(load) !== null || val(reps) !== null) && [load, reps].every((x) => !x || x.checkValidity())) { if (reps && reps.value === "") reps.value = goal; return write(); } };
        mark.addEventListener("click", act(async () => {
          if (!isDone(st.log)) return st.finish();
          if (val(load) === null && val(reps) === null) return run(async () => { ok(await sb.from("workout_logs").delete().eq("id", st.log.id)); keep(st.log, null); st.log = null; paint(); });
          await write(false); // unchecking keeps the numbers as a draft
        }));
        // Every number saves the moment it's entered. Reps on a set not yet checked off finish it, like before.
        if (!readOnly) for (const x of [load, reps]) x?.addEventListener("input", () => refresh());
        if (!readOnly) for (const x of [load, reps]) x?.addEventListener("change", () => {
          if (!valid()) return; item.sets.forEach((y) => y.hint());
          if (isDone(st.log)) return write(true);
          if (x === reps && reps.value !== "") return st.finish();
          if (val(load) === null && val(reps) === null) { if (st.log) run(async () => { ok(await sb.from("workout_logs").delete().eq("id", st.log.id)); keep(st.log, null); st.log = null; paint(); }); return; }
          write(false);
        });
        st.el = el;
        return st;
      };
      for (let n = 1; n <= count; n++) item.sets.push(setRow(n));
      item.sets.forEach((x) => x.hint());

      // Swapping redraws this one exercise. Sets already logged stay, and are marked with what was done instead.
      const swapTo = async (pick) => {
        await Promise.all(item.sets.map((y) => y.flush())); await Promise.all(pending);
        if (pick && !swapped.has(pick.id)) { const got = await exercisesById([pick.id]).catch(() => new Map()); swapped.set(pick.id, got.get(pick.id) ?? pick); }
        if (pick) { const more = await earlier([swapped.get(pick.id)]).catch(() => []), have = new Set(past.map((l) => l.id)); past.push(...more.filter((l) => !have.has(l.id))); }
        if (pick && pick.id !== r.exercise_id) swaps[r.id] = pick.id; else delete swaps[r.id];
        saveSwaps();
        const ids = item.sets.map((x) => x.log?.id).filter(Boolean), note = swapNote(pick && pick.id !== r.exercise_id ? swapped.get(pick.id) : null);
        if (ids.length && !readOnly) {
          const fixed = await sb.from("workout_logs").update({ notes: note }).in("id", ids).select().then(ok).catch(() => []);
          for (const f of fixed) keep(logs.find((l) => l.id === f.id), f);
        }
        const wasOpen = !body.hidden, pos = items.indexOf(item);
        items.splice(pos, 1);
        const el = exercise(r, i, pos);
        item.el.replaceWith(el);
        items[pos].open(wasOpen);
        el.classList.add("ax-swapped-now");
        refresh();
        toast(swaps[r.id] ? `Swapped to ${items[pos].name}` : `Back to ${planned.name}`);
      };

      const sum = h("span", { class: "ax-sum" }), all = h("button", { type: "button", class: "ax-check big", "aria-label": `Check off every set of ${name}`, disabled: readOnly, onclick: act(async () => { if (item.done()) return item.open(); for (const x of item.sets) await x.finish(true); startRest(0); advance(item); }) }, icon("check"));
      // One button opens the video with the form cues under it; Swap sits beside it.
      const acts = h("div", { class: "ax-acts" },
        h("button", { type: "button", class: "ax-act", onclick: () => (hasGuide(ex) ? formGuide(ex, name) : playVideo(ex, name)) }, icon("play"), "Video & form"),
        readOnly ? null : h("button", { type: "button", class: "ax-act", onclick: () => chooseSwap({ original: planned, current: ex, coachText: altText, onPick: (c) => swapTo(c).catch((e) => toast(e.message, true)) }) }, icon("swap"), "Swap"));
      const body = h("div", { class: "ax-open", id: `ax-${r.id}`, hidden: true },
        instead ? h("p", { class: "ax-was" }, icon("swap"), h("span", {}, "Swapped from ", h("b", {}, planned.name)), readOnly ? null : h("button", { type: "button", onclick: () => swapTo(null).catch((e) => toast(e.message, true)) }, "Undo")) : null,
        acts,
        plainNote.trim() ? h("p", { class: "ax-note" }, plainNote.trim()) : null,
        altText && !instead ? h("p", { class: "ax-alt" }, h("small", {}, `Alternative exercise${altWhen ? ` ${altWhen}` : ""}`), altText) : null,
        aim ? h("div", { class: "ax-aim" }, h("p", {}, aim.build ? "Work up to " : "Suggested ", h("b", {}, `${aim.weight} lb`)), h("small", {}, `${fmt(aim.from.date, { month: "short", day: "numeric" })}: ${aim.from.weight} lb × ${aim.from.reps}. ${aim.note}`))
          : top1 ? h("p", { class: "ax-last" }, "Last time ", h("b", {}, `${Number(top1.load_lbs)} lb${top1.reps ? ` × ${top1.reps}` : ""}`)) : null,
        h("div", { class: "ax-log" }, h("div", { class: "ax-cols", "aria-hidden": "true" }, h("span", {}, "Set"), wk ? h("span", {}, wk === "BW" ? "Added lb" : "Weight, lb") : null, h("span", {}, goal ? "Reps" : "Target"), h("span", {})),
          h("ol", { class: "ax-sets" }, item.sets.map((x) => x.el))));
      const toggle = h("button", { type: "button", class: "ax-main", "aria-expanded": "false", "aria-controls": `ax-${r.id}`, onclick: () => item.open() },
        h("span", {}, h("b", {}, alone ? null : h("em", {}, tag[i]), name), h("span", { class: "ax-do" }, instead ? h("i", { class: "ax-swap-tag" }, "Swapped") : null, doseLine(r))), sum, icon("down"));
      item.open = (want = body.hidden) => { body.hidden = !want; toggle.setAttribute("aria-expanded", String(want)); item.el.classList.toggle("open", want); };
      item.paint = () => {
        const fin = item.done(), w = item.sets.map((x) => Number(x.log?.load_lbs)).filter(Boolean), n = item.logs().length;
        item.el.classList.toggle("fin", fin); all.setAttribute("aria-pressed", String(fin));
        sum.replaceChildren(...(w.length ? [h("b", {}, String(Math.max(...w))), " lb"] : n && !fin ? [`${n} of ${count}`] : []));
        item.sets.forEach((x) => x.hint());
      };
      item.el = h("li", { class: `ax-ex${instead ? " swapped" : ""}` }, h("div", { class: "ax-line" }, all, toggle), body);
      items.splice(at, 0, item);
      item.paint();
      return item.el;
    };

    // One card per block, in the order they're done. Everything inside a card belongs together: a superset or circuit says how to alternate.
    for (const b of blocks) {
      const how = howTo(b.map((r) => tag[rows.indexOf(r)]), b.map((r) => r.sets ?? 1)), state = h("span", { class: "ax-block-ok" });
      const name = blockName(b, s.kind), el = h("section", { class: `ax-block${how.kind ? " ax-pair" : ""}` },
        h("header", { class: "ax-block-top" }, h("i", { class: "ax-letter", "aria-hidden": "true" }, b[0].block), h("span", {}, h("h2", {}, name), how.text ? h("p", {}, h("b", {}, `${how.kind}. `), how.text.replace("then ", "then\u00a0")) : null), state),
        h("ul", {}, b.map((r) => exercise(r, rows.indexOf(r)))));
      panels.push({ block: b[0].block, el, state });
    }
    refresh();

    const exit = async () => { closed = true; stopRest(); leave = null; await Promise.all(items.flatMap((x) => x.sets.map((y) => (readOnly ? null : y.flush())))); await Promise.all(pending); };
    const back = () => history.back();
    leave = async () => { await exit(); go(tab); };
    const note = h("textarea", { maxlength: 1000, readonly: readOnly, rows: 3, placeholder: readOnly ? "" : "How it felt, anything that hurt, questions", value: progress.get(s.id)?.data?.note ?? "" });
    const finish = act(async () => {
      await Promise.all(items.flatMap((x) => x.sets.map((y) => y.flush()))); await Promise.all(pending);
      if (items.some((x) => x.sets.some((y) => y.failed))) throw new Error("Some sets didn't save. Check your connection, then finish again.");
      await saving;
      const p = ok(await sb.from("module_progress").upsert({ user_id: me, module_id: s.id, completed_at: new Date().toISOString(), data: { ...(progress.get(s.id)?.data ?? {}), note: note.value.trim(), swaps: { ...swaps } } }).select().single());
      progress.set(s.id, p); stopRest(); closed = true;
      finished(s, items, rows.length);
    });

    finishBtn.addEventListener("click", finish); early.addEventListener("click", finish);

    // The coach's own "Warm-up: ..." line sits with the warm-up. Other labelled notes get a label; anything else shows as a plain line.
    const said = (s.notes ?? "").split("\n").map((x) => x.trim()).filter(Boolean), isWarm = (x) => /^warm-?up:\s+/i.test(x), started = logs.some(isDone);
    const demo = async (name) => { try { const e = (await library()).find((x) => x.name === name), got = e && (await exercisesById([e.id])).get(e.id); if (got) formGuide(got, name); else throw new Error("That video isn't available right now."); } catch (e) { toast(e.message, true); } };
    const warm = warmupCard({ session: s, rows, date: s.date < today() ? s.date : today(), saved: progress.get(s.id)?.data?.warmup, save: (w) => saveData(s, { warmup: w }), demo, note: said.filter(isWarm).map((x) => x.replace(/^warm-?up:\s+/i, "")).join(" "), readOnly, icon, open: !readOnly && !done(s) && !started });
    const brief = said.filter((x) => !warm || !isWarm(x)).map((x) => { const m = x.match(/^([A-Z][\w -]{2,18}):\s+(.+)$/); return m ? h("div", {}, h("dt", {}, m[1]), h("dd", {}, m[2])) : h("div", {}, h("dd", {}, x)); });
    const title = h("h1", { tabindex: "-1" }, s.title);
    screen.replaceChildren(
      h("header", { class: "ax-top" }, iconBtn("back", "Back", back), h("div", {}, h("small", {}, `${fmt(s.date, { weekday: "short", month: "short", day: "numeric" })}, week ${s.week}`), title), bell, rows.length ? total.el : ""),
      h("div", { class: "ax-body" }, brief.length ? h("dl", { class: "ax-brief" }, brief) : "", panels.length ? h("div", { class: "ax-list" }, warm?.el, panels.map((p) => p.el)) : "", rows.length ? "" : nothing("No exercises listed", "Ask Charlie what's planned for this one."),
        !readOnly || note.value ? h("section", { class: "ax-tell" }, field("Note to your coach", note)) : "", readOnly ? "" : early),
      readOnly ? "" : h("footer", { class: "ax-foot" }, rest, upBar, finishBtn));
    document.body.classList.add("ax-live");
    const start = items.find((x) => !x.done());
    if (start && !done(s) && !readOnly) items.filter((x) => x.r.block === start.r.block && !x.done()).forEach((x) => x.open(true));
    history.pushState({ ax: s.id }, "");
    top(); title.focus({ preventScroll: true });
  }

  // ---------- Finished ----------
  function finished(s, items) {
    const logs = items.flatMap((x) => x.logs()), moved = logs.reduce((t, l) => t + Number(l.load_lbs ?? 0) * Number(l.reps ?? 0), 0);
    const bests = items.map((x) => [x.name, Math.max(0, ...x.logs().map((l) => Number(l.load_lbs ?? 0))), x.best]).filter(([, now, was]) => was && now > was);
    const r = ring(), n = items.filter((x) => x.done()).length;
    r.set(0, items.length, "exercises done");
    leave = () => go("today"); picked = s.date;
    const h1 = h("h1", { tabindex: "-1" }, "Workout done");
    screen.replaceChildren(h("div", { class: "ax-win" }, r.el, h1, h("p", {}, s.title),
      h("dl", {}, h("div", {}, h("dt", {}, logs.length === 1 ? "Set" : "Sets"), h("dd", {}, String(logs.length))), moved ? h("div", {}, h("dt", {}, "Pounds lifted"), h("dd", {}, Math.round(moved).toLocaleString())) : null),
      bests.length ? h("section", { class: "ax-panel" }, h("h3", {}, bests.length === 1 ? "New best" : "New bests"), bests.map(([name, now, was]) => h("p", { class: "ax-best" }, h("span", {}, name), h("b", {}, `${now} lb`), h("em", {}, `+${Math.round((now - was) * 10) / 10}`)))) : null,
      h("button", { type: "button", class: "ax-cta", onclick: () => history.back() }, "Back to today")));
    top(); h1.focus({ preventScroll: true });
    setTimeout(() => r.set(n, items.length, "exercises done"), 60);
  }

  // ---------- Progress ----------
  async function progressTab() {
    // Every saved weight. A swapped exercise gets its own graph under the name of what was actually done.
    const logs = await allRows((from, to) => sb.from("workout_logs").select("exercise_name, performed_on, load_lbs, reps, prescribed, notes").eq("user_id", me).gt("load_lbs", 0).order("performed_on", { ascending: false }).order("updated_at", { ascending: false }).order("id").range(from, to).then(ok));
    const lifts = liftGraphs(logs), names = lifts.map((x) => x.name), count = [...progress.values()].filter((p) => p.completed_at).length;
    // Bars are blue until the weight goes up from the first day. A gain turns the bar green, deeper the bigger it is (fullest at +15%).
    const shade = (v, from) => (v > from ? (0.15 + 0.85 * Math.min(1, (v - from) / from / 0.15)).toFixed(2) : -1);
    // start: the weight from the very first day, which may be further back than the bars on show.
    const graph = (name, pts, example, est, start = pts[0][1]) => {
      const max = Math.max(...pts.map((p) => p[1])), diff = pts.at(-1)[1] - start;
      return h("section", { class: `ax-panel ax-chart${example ? " ax-sample" : ""}` }, h("div", { class: "ax-chart-top" }, h("h3", {}, name), example ? h("em", {}, "Example") : pts.length > 1 && diff ? h("em", { class: diff > 0 ? "up" : "" }, `${diff > 0 ? "+" : ""}${diff} lb`) : ""),
        h("p", {}, example ? "Heaviest set each week" : "Heaviest set each day"),
        h("ol", { class: "ax-bars" }, pts.map(([d, v], i) => { const g = shade(v, start); return h("li", { class: `${i === pts.length - 1 ? "now" : ""}${g < 0 ? " flat" : ""}`, style: `--i:${i}` }, h("b", {}, String(v)), h("i", { style: `--h:${(v / max) * 100}%;--g:${Math.max(0, g)}` }), h("span", {}, d)); })),
        est ? h("div", { class: "ax-max" }, h("small", {}, "Estimated max"), h("b", {}, `${est} lb`)) : null,
        pts.length > 1 ? h("p", { class: "ax-shade" }, h("i", {}), "Blue is no gain yet. Green means more weight than your first day, deeper as it climbs") : null);
    };
    const head = h("header", { class: "ax-hello" }, h("p", {}, count ? `${count} workout${count === 1 ? "" : "s"} finished` : "Every workout counts"), h("h1", {}, "Progress"));
    if (!names.length) {
      const weeks = (...v) => v.map((x, i) => [`Wk ${i + 1}`, x]);
      return [head, h("section", { class: "ax-panel ax-empty" }, h("h3", {}, readOnly ? `${first || "Your athlete"}'s graphs start with the first weight logged` : "Log your weights to build your graphs"),
        h("p", {}, readOnly ? "Each lift gets its own graph here as weights are logged. Here's how they'll look." : "Enter the weight for each set during a workout. Every lift you log gets its own graph here, so you can watch your numbers climb. Here's how yours will look.")),
        graph("Barbell Bench Press", weeks(135, 140, 145, 155), true), graph("Back Squat", weeks(185, 195, 205, 225), true)];
    }
    const spot = h("div", {}), show = (name) => {
      const { days, max } = lifts.find((x) => x.name === name);
      spot.replaceChildren(graph(name, days.slice(-8).map(([d, v]) => [fmt(d, { month: "numeric", day: "numeric" }), v]), false, max, days[0][1]));
    };
    show(names[0]);
    return [head, field("Exercise", h("select", { onchange: (e) => show(e.target.value) }, options(names))), spot];
  }

  // ---------- Chat ----------
  async function feedbackTab() {
    const parents = readOnly ? [] : ok(await sb.from("guardian_links").select("guardian_id").eq("athlete_id", me).eq("status", "active"));
    return [h("header", { class: "ax-talk" }, h("span", { class: "ax-face", "aria-hidden": "true" }, "CW"), h("div", {}, h("h1", {}, "Coach Charlie"), readOnly ? h("p", {}, `Chat with ${first || "your athlete"}`) : null)),
      chat({ athleteId: me, side: readOnly ? "parent" : "athlete", onRead: () => countNew().catch(() => {}),
        start: readOnly ? ["No messages yet", `Messages between ${first || "your athlete"} and Charlie show up here.`] : ["Your coach is here", "Ask about a workout, send an update, or tell Charlie how you're feeling."],
        hint: readOnly ? `You can read this chat. Only ${first || "your athlete"} and Charlie can write in it.` : parents.length ? "Your parent or guardian can read this chat too." : null })];
  }
  // ---------- Profile ----------
  function profileScreen() {
    const finished = [...progress.values()].filter((p) => p.completed_at).length, program = (sessions.filter((s) => s.date <= today()).at(-1) ?? sessions[0])?.program;
    const papers = h("div", { class: "app ax-bill ax-papers" }); // the signed forms, once there are any
    import("./paperwork.js?v=1").then((m) => m.paperwork(me)).then((card) => { if (card) papers.replaceChildren(card); }).catch(() => {});
    const dates = readOnly ? null : h("button", { type: "button", class: "ax-row", onclick: () => go("schedule") }, h("i", { class: "k-game" }), h("span", {}, h("b", {}, "Games, tournaments and showcases"), h("small", {}, "See your dates on the schedule")), icon("next"));
    return profileTab({ athlete, readOnly, signOut, extras: [dates, papers].filter(Boolean), stats: [["Workouts finished", String(finished)], ["Streak", String(streak())], ...(program ? [["Program", program.title]] : [])] });
  }
  await go(location.hash === "#profile" ? "profile" : "today");
}
