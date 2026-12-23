// Video and Swap for one exercise in a workout.
// Video plays the YouTube demo in a sheet. Swap lists exercises that train the same thing with other equipment,
// so an athlete without a barbell (or a machine, or a bench) can still do the work. Swaps are saved with the workout.
import { sb, ok, h } from "./lib.js?v=3";

const LIB_COLS = "id, name, category, level, equipment, primary_muscles, video_url";
export const FULL_COLS = "id, name, category, equipment, primary_muscles, video_url, coaching_cues, instructions, purpose, common_mistakes, easier, harder, source_name, source_url";

// ---------- The exercise library, loaded once ----------
let lib = null;
export const library = () => (lib ??= sb.from("exercises").select(LIB_COLS).eq("is_published", true).order("name").limit(1000).then(ok).catch((e) => { lib = null; throw e; }));
const full = new Map();
export const exercisesById = async (ids) => {
  const need = [...new Set(ids)].filter((id) => id && !full.has(id));
  if (need.length) for (const e of ok(await sb.from("exercises").select(FULL_COLS).in("id", need))) full.set(e.id, e);
  return new Map(ids.filter((id) => full.has(id)).map((id) => [id, full.get(id)]));
};

// ---------- What kind of movement and what gear ----------
// Order matters: the first match wins, so "Leg Press Calf Raise" is a calf raise and "Squat Jump" is a jump.
const PATTERNS = [
  ["calf", /calf|calves|ankle/],
  ["carry", /carry|farmer|suitcase|waiter/],
  ["throw", /throw|toss|slam|scoop|chest pass|shot put/],
  ["jump", /jump|bound|\bhop|depth|pogo/],
  ["bridge", /hip thrust|bridge|glute kickback/],
  ["triceps", /tricep|skull|pushdown|kickback/],
  ["lunge", /split squat|lunge|step-?up|single-leg squat|pistol|skater squat|cossack/],
  ["squat", /squat|leg press|wall sit/],
  ["hamstring", /nordic|leg curl|hamstring|glute-ham|slider curl/],
  ["hinge", /deadlift|\brdl\b|romanian|good morning|swing|hinge|pull-through/],
  ["vpress", /overhead press|shoulder press|push press|military|landmine press|pike|jerk|arnold/],
  ["hpress", /bench|push-?up|floor press|chest press|\bdips?\b/],
  ["vpull", /pull-?up|chin-?up|pulldown|pull-down/],
  ["row", /\brow\b|rows\b|inverted row/],
  ["curl", /curl/],
  ["raise", /raise|\bfly\b|flye|face pull|pull-apart|\by-?t-?w\b|external rotation/],
  ["brace", /side plank|pallof|chop|copenhagen|anti-rotation|side bend|suitcase/],
  ["plank", /plank|dead ?bug|bird ?dog|rollout|hollow|body saw|walkout/],
  ["crunch", /crunch|sit-?up|v-up|leg raise|toes to bar|jackknife/],
  ["sprint", /sprint|acceleration|flying|build-?up|wall drive|march|skip/],
  ["cardio", /bike|rower|rowing|ski|run|jog|rope|shuttle|tempo/],
];
export const pattern = (name) => PATTERNS.find(([, re]) => re.test((name ?? "").toLowerCase()))?.[0] ?? null;

const KIT_TAG = { Bodyweight: "BW", Dumbbells: "DB", Kettlebell: "KB", Band: "BD", "Med ball": "MB", Barbell: "BB", Machine: "MC", Gear: "EQ" };
export const GEAR = ["Barbell", "Dumbbells", "Bodyweight", "Kettlebell", "Band", "Med ball", "Machine", "Gear"];
// Still bodyweight work: something to hang from, push off, stand on or run around.
const BODY_ONLY = /^(bench|incline bench|box|boxes|low platform|pull-up bar|dip bars|wall|wall or partner|wall or doorway|partner|cones|hill|pad)$/;
export function gear(e) {
  const s = (e?.equipment ?? []).join(" | ").toLowerCase();
  if (!s) return "Bodyweight";
  if (/inverted row/i.test(e?.name ?? "")) return "Bodyweight"; // a bar in a rack, but it's bodyweight work
  if (/barbell(?! or dumbbells)|trap bar|landmine|ez bar|\brack\b|bumper/.test(s)) return "Barbell";
  if (/dumbbell/.test(s)) return "Dumbbells";
  if (/kettlebell/.test(s)) return "Kettlebell";
  if (/band/.test(s)) return "Band";
  if (/machine|cable|sled|bike|glute-ham/.test(s)) return "Machine";
  if (/medicine|slam ball|med ball/.test(s)) return "Med ball";
  // Bodyweight means nothing extra to hold or use. A stability ball, ladder, hurdles or a rope count as other gear.
  return e.equipment.every((q) => BODY_ONLY.test(q.trim().toLowerCase())) ? "Bodyweight" : "Gear";
}
const gearText = (e) => (e.equipment?.length ? e.equipment.join(", ") : "No equipment");

// ---------- Ranking the swaps ----------
// Only the same movement is offered. Within it, the same muscles and level score highest.
// The tabs: Coach's choice (the best barbell, dumbbell and bodyweight option), then Barbell, Dumbbell, Bodyweight, Machine and Other.
export const TABS = [["Barbell", "Barbell"], ["Dumbbells", "Dumbbell"], ["Bodyweight", "Bodyweight"], ["Machine", "Machine"], ["Other", "Other"]];
const CHOICE = ["Barbell", "Dumbbells", "Bodyweight"];
// Kettlebells, bands, med balls and other gear go under Other.
export const tabOf = (c) => { const g = gear(c); return TABS.some(([t]) => t === g) ? g : "Other"; };
const PER_TAB = 6;
const HOLD = /\bhold\b|wall sit|isometric/i, ODD = /overhead squat|zercher|pause|deficit|tempo/i, PLYO = /jump|bound|\bhop|plyo|depth|pogo|throw|slam/i, LEVEL = { beginner: 0, intermediate: 1, advanced: 2 };
const NOT_MOVES = new Set(["barbell", "dumbbell", "dumbbells", "kettlebell", "band", "cable", "machine", "medicine", "ball", "single", "arm", "leg", "single-arm", "single-leg", "with", "to", "and", "the", "standing", "seated", "lying", "half-kneeling", "goblet", "landmine", "trap", "bar", "stability"]);
const words = (n) => (n ?? "").toLowerCase().split(/[^a-z-]+/).filter((w) => w.length > 2 && !NOT_MOVES.has(w));
export function alternatives(ex, all, { coachText } = {}) {
  const none = { list: [], coachPick: null, byTab: new Map(), choice: [], best: new Set() };
  if (!ex) return none;
  const move = pattern(ex.name), muscles = ex.primary_muscles ?? [], kit = gear(ex), mine = new Set(words(ex.name));
  const scored = [];
  for (const c of all) {
    if (c.id === ex.id || c.name === ex.name) continue;
    const cm = c.primary_muscles ?? [];
    const shared = cm.filter((m) => muscles.includes(m)).length, samePattern = move && pattern(c.name) === move;
    // Only the same movement and the same kind of work count: a squat for a squat, a row for a row.
    // Exercises with no known movement need the same main muscle. Holds only swap for holds, jumps for jumps.
    if (c.category !== ex.category) continue;
    if (move ? !samePattern : !cm[0] || cm[0] !== muscles[0]) continue;
    if (HOLD.test(c.name) !== HOLD.test(ex.name) || PLYO.test(c.name) !== PLYO.test(ex.name)) continue;
    // Odd variations and harder versions rank lower; names that share the movement words rank higher.
    const off = (ODD.test(c.name) && !ODD.test(ex.name) ? 1.5 : 0) + ((LEVEL[c.level] ?? 1) > (LEVEL[ex.level] ?? 1) ? 2 : 0);
    const near = Math.min(6, 3 * words(c.name).filter((w) => mine.has(w)).length);
    let score = -off + near + (samePattern ? 6 : 0) + (cm[0] && cm[0] === muscles[0] ? 4 : 0) + shared * 2 + (c.category === ex.category ? 2 : 0) + (gear(c) !== kit ? 2 : 0) + (c.level && c.level === ex.level ? 1 : 0) + (c.video_url ? 0.5 : 0);
    if (score >= 6) scored.push([score, c]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
  let list = scored.map(([, c]) => c);
  // The coach's own written alternative ("Alternative exercise: Goblet Squat") goes first when it matches the library.
  const said = (coachText ?? "").toLowerCase().trim();
  const pick = said ? all.find((c) => c.name.toLowerCase() === said) ?? all.find((c) => c.id !== ex.id && said.includes(c.name.toLowerCase()) && c.name.length > 5) : null;
  const coachPick = pick && pick.id !== ex.id ? pick : null;
  if (coachPick) list = [coachPick, ...list.filter((c) => c.id !== coachPick.id)];
  const byTab = new Map();
  for (const c of list) { const t = tabOf(c), l = byTab.get(t) ?? []; if (l.length < PER_TAB) byTab.set(t, [...l, c]); }
  // Coach's choice: the best barbell, dumbbell and bodyweight option (the coach's own pick wins its kind of equipment).
  const choice = [];
  for (const t of CHOICE) { const c = byTab.get(t)?.[0]; if (c) choice.push({ c, why: `Coach's choice, ${label(t).toLowerCase()}` }); }
  if (!choice.length) for (const t of ["Machine", "Other"]) { const c = byTab.get(t)?.[0]; if (c) choice.push({ c, why: `Coach's choice, ${label(t).toLowerCase()}` }); }
  return { list, coachPick, byTab, choice, best: new Set(choice.map(({ c }) => c.id)) };
}
const label = (t) => TABS.find(([k]) => k === t)?.[1] ?? t;

// ---------- Sheets ----------
const ICON = {
  play: '<path d="M8.5 5.8v12.4L18.5 12z" fill="currentColor" stroke="none"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  swap: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>', ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>', undo: '<path d="M9 7L4 12l5 5M4 12h11a5 5 0 010 10h-2"/>', next: '<path d="M9 5l7 7-7 7"/>',
};
export const svg = (name) => {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="ax-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
  return t.content.firstChild;
};
function sheet(label, ...kids) {
  const d = h("dialog", { class: "ax-sheet", "aria-label": label, onclose: () => d.remove(), onclick: (ev) => { if (ev.target === d) d.close(); } }, h("div", { class: "ax-sheet-in" }, ...kids));
  document.body.append(d);
  d.showModal();
  return d;
}
const closeBtn = (get) => h("button", { type: "button", class: "ax-round", "aria-label": "Close", onclick: () => get().close() }, svg("close"));

export const youtubeId = (url) => url?.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)?.[1] ?? null;
export const youtubeLink = (e, name) => e?.video_url || `https://www.youtube.com/results?search_query=${encodeURIComponent(`${name} exercise demo`)}`;

// The demo plays right away inside the app. With no saved video, YouTube opens on a search for the exercise.
export function playVideo(e, name) {
  const id = youtubeId(e?.video_url);
  if (!id) { window.open(youtubeLink(e, name), "_blank", "noopener"); return; }
  let d;
  d = sheet(`${name} video`,
    h("header", {}, h("div", {}, h("small", {}, "Video demo"), h("h2", {}, name)), closeBtn(() => d)),
    h("div", { class: "ax-video ax-video-live" }, h("iframe", { src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1&modestbranding=1`, title: `${name} demo`, allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin" })),
    h("a", { class: "ax-yt", href: e.video_url, target: "_blank", rel: "noopener" }, svg("ext"), "Watch on YouTube"));
}

// Swaps in tabs: Coach's choice first, then one tab per kind of equipment. onPick(exercise or null) swaps, or puts the original back.
export async function chooseSwap({ original, current, coachText, onPick }) {
  let d;
  const list = h("ul", { class: "ax-swaps", role: "tabpanel", "aria-live": "polite" }, h("li", { class: "ax-swaps-wait" }, "Finding swaps"));
  const tabs = h("div", { class: "ax-tabs", role: "tablist", "aria-label": "Equipment" });
  tabs.hidden = true;
  const back = current && current.id !== original.id
    ? h("button", { type: "button", class: "ax-swap-back", onclick: () => { d.close(); onPick(null); } }, svg("undo"), h("span", {}, "Go back to ", h("b", {}, original.name)))
    : null;
  d = sheet(`Swap ${original.name}`,
    h("header", {}, h("div", {}, h("small", {}, "Swap exercise"), h("h2", {}, current?.name ?? original.name)), closeBtn(() => d)),
    h("p", { class: "ax-swap-why" }, "Missing the equipment, or something doesn't feel right? Pick one that trains the same thing."),
    back, tabs, list,
    h("p", { class: "ax-swap-note" }, "Swaps are saved with your workout, so Charlie can see what you did."));
  let options;
  try { options = alternatives(original, await library(), { coachText }); }
  catch { list.replaceChildren(h("li", { class: "ax-swaps-wait" }, "Couldn't load swaps. Check your connection and try again.")); return; }
  const { list: all, byTab, choice, best } = options;
  if (!all.length) { list.replaceChildren(h("li", { class: "ax-swaps-wait" }, "No close swaps for this one yet. Ask Charlie in the chat.")); return; }
  const names = [["Choice", "Coach's choice"], ...TABS.filter(([t]) => byTab.get(t)?.length)];
  let want = "Choice";
  const row = (c, i, why) => h("li", { style: `--i:${i}` }, h("button", { type: "button", class: `ax-swap${c.id === current?.id ? " on" : ""}`, "aria-current": c.id === current?.id ? "true" : null, onclick: () => { d.close(); onPick(c); } },
    h("span", { class: "ax-swap-kit", "data-kit": gear(c) }, KIT_TAG[gear(c)]),
    h("span", {}, why ? h("i", { class: "ax-swap-eyebrow pick" }, why) : null, h("b", {}, c.name), h("small", {}, gearText(c))),
    svg("next")));
  const draw = () => {
    tabs.replaceChildren(...names.map(([k, text]) => h("button", { type: "button", role: "tab", "aria-selected": String(k === want), class: k === "Choice" ? "ax-tab-choice" : null,
      onclick: (ev) => { want = k; draw(); ev.currentTarget?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" }); } }, text)));
    tabs.hidden = false;
    list.replaceChildren(...(want === "Choice"
      ? choice.map(({ c, why }, i) => row(c, i, why))
      : byTab.get(want).map((c, i) => row(c, i, best.has(c.id) ? "Coach's choice" : null))));
  };
  draw();
}

// ---------- Remembering swaps ----------
// Kept on this phone right away and saved with the workout, so they follow the athlete to any device.
const key = (moduleId) => `btl-swaps-${moduleId}`;
export function savedSwaps(moduleId, fromServer) {
  let here = {};
  try { here = JSON.parse(localStorage.getItem(key(moduleId)) ?? "{}"); } catch {}
  return { ...(fromServer ?? {}), ...here };
}
export function rememberSwaps(moduleId, swaps) {
  try { Object.keys(swaps).length ? localStorage.setItem(key(moduleId), JSON.stringify(swaps)) : localStorage.removeItem(key(moduleId)); } catch {}
}
export const SWAP_NOTE = /^Swapped for (.+)$/;
export const swapNote = (e) => (e ? `Swapped for ${e.name}` : null);
