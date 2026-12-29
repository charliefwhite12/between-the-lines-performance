// Picks the day's warm-up from what the workout trains. No page or database code in here, so it is easy to test.
// Five short moves: one to get warm, two to loosen the joints the day uses, two to wake up the muscles.
// The pick changes from day to day but stays the same all day, so an athlete can leave and come back to it.

const LOWER = new Set(["Quads", "Glutes", "Hamstrings", "Calves", "Adductors", "Hip flexors"]);
const UPPER = new Set(["Chest", "Upper chest", "Lats", "Upper back", "Back", "Traps", "Shoulders", "Rear shoulders", "Rotator cuff", "Triceps", "Biceps", "Forearms", "Grip"]);
export const THEMES = { upper: "Upper body", lower: "Lower body", full: "Full body", speed: "Speed" };

// Recovery days are already easy movement, so they get none.
export function themeOf(session, rows) {
  if (session.kind === "off" || !rows.length) return null;
  if (session.kind === "field") return "speed";
  const said = (session.title ?? "").match(/\b(upper|lower|full)[ -]body\b/i)?.[1]?.toLowerCase();
  if (said) return said;
  const areas = rows.map((r) => r.exercises?.primary_muscles?.[0]), low = areas.filter((m) => LOWER.has(m)).length, up = areas.filter((m) => UPPER.has(m)).length;
  if (low >= 2 && low >= up * 3) return "lower";
  if (up >= 2 && up >= low * 3) return "upper";
  return "full";
}

// [name, how much, name in the exercise library when it has a demo there]. "place" needs a few feet of floor, "move" needs about 20 yards.
const lib = (name, dose) => [name, dose, name];
const POOLS = {
  place: {
    warm: [lib("Jumping Jack", "30 sec"), lib("High Knees", "30 sec, in place"), lib("Butt Kicks", "30 sec, in place"), ["Fast feet", "3 × 10 sec"]],
    upperOpen: [["Arm circles", "10 each way"], lib("Cat-Cow", "8 slow reps"), lib("Plank with Rotation", "4 per side"), ["Open and close arm swings", "15 reps"]],
    upperWake: [lib("Inchworm", "5 reps"), lib("Shoulder I-Y-T-W", "5 of each letter"), lib("Incline Push-Up", "10 slow reps"), ["Shoulder blade push-up", "10 reps, arms straight"]],
    lowerOpen: [["Leg swings", "10 each way, per leg"], lib("Lunge with Elbow to Instep", "4 per side"), lib("Standing Ankle Mobilization", "8 per side"), lib("Frankenstein Gate Opener", "6 per side")],
    lowerWake: [["Bodyweight squat", "10 slow reps"], lib("Floor Bridge", "10 reps, 2 sec at the top"), lib("Forward Lunge", "6 per leg"), ["Side lunge, no weight", "6 per side"]],
    speedWake: [lib("Ankle Hops (Pogos)", "2 × 10"), lib("A-March", "10 per leg, in place"), ["Bodyweight squat", "10 reps"]],
  },
  move: {
    warm: [lib("Easy Skip", "2 × 20 yd"), lib("Jog", "2 × 40 yd, easy"), lib("Side Skip", "20 yd each way"), lib("Backpedal", "2 × 20 yd, easy")],
    upperOpen: [["Skip with arm circles", "20 yd each direction"], ["Side shuffle with arm swings", "20 yd each way"], lib("Spider Walk", "10 yd")],
    upperWake: [lib("Inchworm", "10 yd"), lib("Bear Crawl", "2 × 10 yd"), ["Bear crawl, backward", "10 yd"]],
    lowerOpen: [["Walking knee hug", "10 yd"], ["Walking toe kicks", "10 yd"], lib("Lunge with Elbow to Instep", "10 yd, walking"), lib("Frankenstein Gate Opener", "10 yd, walking")],
    lowerWake: [["Walking lunge", "10 yd"], lib("Carioca", "15 yd each way"), lib("Lateral Shuffle", "15 yd each way"), lib("A-March", "15 yd")],
    speedWake: [lib("A-Skip", "2 × 15 yd"), lib("Straight-Leg Run", "2 × 15 yd"), lib("Build-Up Run", "2 × 30 yd, up to 80% speed"), lib("High Knees", "2 × 10 yd")],
  },
};
const PLAN = { upper: [["warm", 1], ["upperOpen", 2], ["upperWake", 2]], lower: [["warm", 1], ["lowerOpen", 2], ["lowerWake", 2]], full: [["warm", 1], ["lowerOpen", 1], ["upperOpen", 1], ["lowerWake", 1], ["upperWake", 1]], speed: [["warm", 1], ["lowerOpen", 2], ["speedWake", 2]] };

export function warmup(theme, mode, date) {
  const day = Math.floor(Date.parse(date) / 864e5), pools = POOLS[mode] ?? POOLS.place, out = [];
  for (const [part, n] of PLAN[theme] ?? []) {
    const list = pools[part];
    for (let i = 0; i < n; i++) { const [name, dose, demo] = list[(day * n + i) % list.length]; if (!out.some((m) => m.name === name)) out.push({ name, dose, demo: demo ?? null }); }
  }
  return out;
}
