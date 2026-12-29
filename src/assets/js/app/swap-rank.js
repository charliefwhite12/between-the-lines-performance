// Works out which exercises can stand in for another. Only the same movement is offered, at the same difficulty or easier, never harder.
// No page or database code in here, so it is easy to test.

// ---------- What kind of movement and what gear ----------
// Order matters: the first match wins, so "Leg Press Calf Raise" is a calf raise and "Squat Jump" is a jump.
const PATTERNS = [
  ["wrist", /wrist|forearm/],
  ["squat-press", /squat to press/],
  ["calf", /calf|calves|ankle/],
  ["carry", /carry|farmer|suitcase|waiter/],
  ["throw", /throw|toss|slam|scoop|chest pass|shot put/],
  ["jump", /jump|bound|\bhop|depth|pogo/],
  ["bridge", /hip thrust|bridge|glute kickback/],
  ["triceps", /tricep|skull|pushdown|kickback/],
  ["lunge", /split squat|lunge|step-?(?:up|down)|single-leg squat|pistol|skater squat|cossack/],
  ["squat", /squat|leg press|leg extension|wall sit/],
  ["hamstring", /nordic|leg curl|hamstring|glute-ham|slider curl/],
  ["hinge", /deadlift|\brdl\b|romanian|good morning|swing|hinge|pull-through/],
  ["vpress", /overhead press|shoulder press|push press|military|landmine press|pike|jerk|arnold/],
  ["hpress", /bench|push-?up|floor press|chest press|hex press|\bdips?\b/],
  ["vpull", /pull-?up|chin-?up|pulldown|pull-down|pullover/],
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

export const KIT_TAG = { Bodyweight: "BW", Dumbbells: "DB", Kettlebell: "KB", Band: "BD", "Med ball": "MB", Barbell: "BB", Machine: "MC", Gear: "EQ" };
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
export const gearText = (e) => (e.equipment?.length ? e.equipment.join(", ") : "No equipment");

// ---------- Ranking the swaps ----------
// Within the same movement, the same muscles and level score highest.
// The tabs: Coach's choice (the best barbell, dumbbell and bodyweight option), then Barbell, Dumbbell, Bodyweight, Machine and Other.
export const TABS = [["Barbell", "Barbell"], ["Dumbbells", "Dumbbell"], ["Bodyweight", "Bodyweight"], ["Machine", "Machine"], ["Other", "Other"]];
const CHOICE = ["Barbell", "Dumbbells", "Bodyweight"];
// Kettlebells, bands, med balls and other gear go under Other.
export const tabOf = (c) => { const g = gear(c); return TABS.some(([t]) => t === g) ? g : "Other"; };
const PER_TAB = 6;
const HOLD = /\bhold\b|wall sit|isometric/i, PLYO = /jump|bound|\bhop|plyo|depth|pogo|throw|slam/i, LEVEL = { beginner: 0, intermediate: 1, advanced: 2 };
const NOT_MOVES = new Set(["barbell", "dumbbell", "dumbbells", "kettlebell", "band", "cable", "machine", "medicine", "ball", "single", "arm", "leg", "single-arm", "single-leg", "with", "to", "and", "the", "standing", "seated", "lying", "half-kneeling", "goblet", "landmine", "trap", "bar", "stability"]);
const words = (n) => (n ?? "").toLowerCase().split(/[^a-z-]+/).filter((w) => w.length > 2 && !NOT_MOVES.has(w));
// Versions that make a lift harder at the same level: less stable, deeper, paused, dropped from a height or a full-bodyweight pull.
const TOUGHER = [/overhead squat/i, /zercher/i, /pause back/i, /deficit/i, /tempo/i, /depth|drop jump/i, /single-leg/i, /medicine ball push-up/i, /barbell squat jump/i, /snatch/i, /^(?!band).*(?:pull-up|chin-up)/i];
const UNEVEN = /single-arm|one-arm|staggered/i; // one side at a time: fine as a swap, but not the first choice for a two-sided lift
// The library's own "make it easier" and "make it harder" lines often name other exercises. Longest names first, so
// "Barbell Squat Jump" isn't also read as "Squat Jump".
function named(text, all) {
  let left = (text ?? "").toLowerCase();
  const found = new Set();
  if (left) for (const c of [...all].sort((a, b) => b.name.length - a.name.length)) { const n = c.name.toLowerCase(); if (left.includes(n)) { found.add(c.id); left = left.replaceAll(n, "|"); } }
  return found;
}
const levelOf = (e) => LEVEL[e.level] ?? 1;
// A written way to make the same exercise easier ("Squat to a box"), for when it isn't just the name of another exercise.
export const easierTip = (ex, all) => (ex?.easier && !named(ex.easier, all).size ? ex.easier : null);
export function alternatives(ex, all, { coachText } = {}) {
  const none = { list: [], coachPick: null, byTab: new Map(), choice: [], best: new Set(), easier: new Set() };
  if (!ex) return none;
  const move = pattern(ex.name), muscles = ex.primary_muscles ?? [], kit = gear(ex), mine = new Set(words(ex.name));
  const scored = [], easierNamed = named(ex.easier, all), harderNamed = named(ex.harder, all);
  const harder = (c) => levelOf(c) > levelOf(ex) || harderNamed.has(c.id) || named(c.easier, [ex]).has(ex.id) || TOUGHER.some((t) => t.test(c.name) && !t.test(ex.name));
  for (const c of all) {
    if (c.id === ex.id || c.name === ex.name) continue;
    if (harder(c)) continue;
    const own = easierNamed.has(c.id); // the library's own easier version always fits, whatever its kind
    const cm = c.primary_muscles ?? [];
    const shared = cm.filter((m) => muscles.includes(m)).length, samePattern = move && pattern(c.name) === move;
    // Only the same movement and the same kind of work count: a squat for a squat, a row for a row.
    // Exercises with no known movement need the same main muscle. Holds only swap for holds, jumps for jumps.
    if (!own) {
      if (c.category !== ex.category) continue;
      if (move ? !samePattern : !cm[0] || cm[0] !== muscles[0]) continue;
      if (HOLD.test(c.name) !== HOLD.test(ex.name) || PLYO.test(c.name) !== PLYO.test(ex.name)) continue;
      if (cm.length && muscles.length && !shared) continue; // same movement, but it has to hit the same muscles too
    }
    // Names that share the movement words rank higher.
    const near = Math.min(6, 3 * words(c.name).filter((w) => mine.has(w)).length);
    const score = near + (samePattern ? 6 : 0) + (cm[0] && cm[0] === muscles[0] ? 4 : 0) + shared * 2 + (c.category === ex.category ? 2 : 0) + (gear(c) !== kit ? 2 : 0) + (c.level === ex.level ? 1 : 0) + (c.video_url ? 0.5 : 0) - (UNEVEN.test(c.name) && !UNEVEN.test(ex.name) ? 5 : 0) + (own ? 4 : 0);
    if (own || score >= 6) scored.push([score, c]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
  let list = scored.map(([, c]) => c);
  const easier = new Set(list.filter((c) => easierNamed.has(c.id) || levelOf(c) < levelOf(ex)).map((c) => c.id));
  // The coach's own written alternative ("Alternative exercise: Goblet Squat") goes first when it matches the library.
  const said = (coachText ?? "").toLowerCase().trim();
  const pick = said ? all.find((c) => c.name.toLowerCase() === said) ?? all.find((c) => c.id !== ex.id && said.includes(c.name.toLowerCase()) && c.name.length > 5) : null;
  const coachPick = pick && pick.id !== ex.id ? pick : null;
  if (coachPick) list = [coachPick, ...list.filter((c) => c.id !== coachPick.id)];
  const byTab = new Map();
  for (const c of list) { const t = tabOf(c), l = byTab.get(t) ?? []; if (l.length < PER_TAB) byTab.set(t, [...l, c]); }
  // Coach's choice: what the coach wrote, then the best barbell, dumbbell and bodyweight option, then the easiest fit if none of those is easier.
  const choice = coachPick ? [{ c: coachPick, why: "Your coach's pick" }] : [];
  for (const t of CHOICE) { const c = byTab.get(t)?.[0]; if (c && c !== coachPick) choice.push({ c, why: `Coach's choice, ${label(t).toLowerCase()}` }); }
  if (!choice.length) for (const t of ["Machine", "Other"]) { const c = byTab.get(t)?.[0]; if (c) choice.push({ c, why: `Coach's choice, ${label(t).toLowerCase()}` }); }
  const step = list.find((c) => easier.has(c.id));
  if (step && !choice.some(({ c }) => easier.has(c.id))) choice.push({ c: step, why: "Coach's choice, easier" });
  return { list, coachPick, byTab, choice, best: new Set(choice.map(({ c }) => c.id)), easier };
}
const label = (t) => TABS.find(([k]) => k === t)?.[1] ?? t;
