// Works out whether an athlete is getting stronger on the main lifts. No page or database code in here, so it is easy to test.
export const KEY_LIFTS = [
  "Back Squat", "Barbell Front Squat", "Goblet Squat", "Leg Press", "Barbell Deadlift", "Trap Bar Deadlift", "Sumo Deadlift", "Barbell Romanian Deadlift", "Dumbbell Romanian Deadlift", "Barbell Hip Thrust",
  "Barbell Bench Press", "Incline Barbell Bench Press", "Dumbbell Bench Press", "Incline Dumbbell Bench Press", "Close-Grip Bench Press", "Standing Overhead Press", "Seated Dumbbell Overhead Press", "Bent-Over Row", "Pendlay Row",
];
export const WEEKS = 12;

// Estimated one-rep max, so 185 x 8 and 205 x 5 can be compared. Reps left in the tank come from the logged RPE, then the planned RPE.
// A set saved without reps counts the planned reps ("4 x 6" means 6).
export function estimate(log) {
  const load = Number(log.load_lbs), reps = Number(log.reps ?? log.prescribed?.match(/x\s*(\d+)/i)?.[1]);
  if (!(load > 0) || !(reps >= 1 && reps <= 15)) return null;
  const rpe = log.rpe ?? log.prescribed?.match(/RPE (\d+(?:\.\d+)?)/)?.[1] ?? 10;
  const total = reps + Math.min(5, 10 - Number(rpe));
  return total <= 1 ? load : load * (1 + total / 30);
}

// First logged day against the best of the last two days (never the first day itself). Under 2.5% either way counts as steady.
export function liftProgress(logs) {
  const lifts = KEY_LIFTS.map((name) => {
    const days = new Map();
    for (const l of logs) {
      const max = l.exercise_name === name ? estimate(l) : null;
      if (max) days.set(l.performed_on, Math.max(days.get(l.performed_on) ?? 0, max));
    }
    if (days.size < 2) return null;
    const best = [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((d) => d[1]);
    const from = best[0], to = Math.max(...best.slice(1).slice(-2)), change = ((to - from) / from) * 100;
    return { name, days: days.size, from: Math.round(from), to: Math.round(to), change: Math.round(change), trend: change >= 2.5 ? "up" : change <= -2.5 ? "down" : "steady" };
  }).filter(Boolean);
  if (!lifts.length) return null;
  const n = (t) => lifts.filter((l) => l.trend === t).length, up = n("up"), down = n("down");
  return { lifts, up, down, verdict: up > down && up * 2 >= lifts.length ? "positive" : down > up && down * 2 >= lifts.length ? "negative" : "mixed" };
}
