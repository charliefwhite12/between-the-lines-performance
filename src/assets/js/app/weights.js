// Suggests today's weight from what the athlete lifted before and the effort (RPE) planned then and now.
// No page or database code in here, so it is easy to test.
const DAY = 864e5, GAP = 28;
const keep = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const timed = (t) => /\b(sec|s|min|yd|yard|yards|m|meters?|miles?)\b/i.test(t);

// "8-10 / leg" is [8, 10]. Times and distances have no reps to work from.
export function repRange(text) {
  const m = timed(text ?? "") ? null : (text ?? "").match(/^\s*(\d+)(?:\s*[-–]\s*(\d+))?/);
  return m && Number(m[1]) ? [Number(m[1]), Number(m[2] ?? m[1])] : null;
}
// "RPE 8" leaves 2 reps. "Build to about 90%" is a share of the best single. "90% speed", "Light" and the rest say nothing about weight.
export function effort(load) {
  const rpe = (load ?? "").match(/RPE\s*(\d+(?:\.\d+)?)/i), share = (load ?? "").match(/(\d+)%(?!\s*speed)/i);
  return rpe ? { left: keep(10 - Number(rpe[1]), 0, 5) } : share ? { share: Number(share[1]) / 100 } : null;
}
const single = (weight, reps) => (reps <= 1 ? weight : weight * (1 + reps / 30)); // estimated one-rep max
const weightFor = (max, reps) => (reps <= 1 ? max : max / (1 + reps / 30));

// One day of one lift. The set weight that shows the most strength speaks for the day.
function dayOf(date, logs, aim) {
  const weights = new Map();
  for (const l of logs) {
    const w = Number(l.load_lbs), m = (l.prescribed ?? "").match(/^(?:\d+ x )?(.*?)(?:(?:^|\s)@ (.*))?$/), plan = effort(m?.[2]), [low, high] = repRange(m?.[1]) ?? [l.reps, l.reps];
    const left = l.rpe != null ? keep(10 - Number(l.rpe), 0, 5) : plan?.left ?? aim.left ?? 0, hit = l.reps >= low;
    // Short on reps means nothing was left. Extra reps don't count as extra strength until they beat what was planned to be left.
    const could = l.rpe != null ? l.reps + left : hit ? Math.max(l.reps, Math.min(l.reps, high) + left) : l.reps;
    if (!weights.has(w)) weights.set(w, []);
    weights.get(w).push({ reps: l.reps, low, hit, known: !!plan || l.rpe != null, extra: l.reps >= (high > low ? high : high + 2), easy: plan?.left >= 4 && l.rpe == null, max: plan?.share && hit ? w / plan.share : single(w, could) });
  }
  const all = [...weights].map(([weight, s]) => ({ date, weight, reps: Math.min(...s.map((x) => x.reps)), low: s[0].low, hit: s.every((x) => x.hit), known: s.every((x) => x.known), extra: s.every((x) => x.extra), easy: s.every((x) => x.easy), max: s.reduce((t, x) => t + x.max, 0) / s.length }));
  const best = all.reduce((a, b) => (b.max > a.max || (b.max === a.max && b.weight > a.weight) ? b : a));
  return { ...best, missed: all.filter((x) => x.weight > best.weight && !x.hit).sort((a, b) => a.weight - b.weight)[0] ?? null }; // a heavier weight tried that day that came up short
}

// today: { reps, load, now }, as written in the program. logs: earlier sets of the same exercise. Sets never checked off don't count.
// Returns null when there's nothing to go on. build: work up to it, the weight is for the last set.
export function suggestWeight({ reps, load, now }, logs) {
  const range = repRange(reps), aim = effort(load);
  if (!range || !aim) return null;
  const days = new Map();
  for (const l of logs) if (l.completed !== false && Number(l.load_lbs) > 0 && l.reps >= 1 && l.performed_on <= now) days.set(l.performed_on, [...(days.get(l.performed_on) ?? []), l]);
  const past = [...days].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([d, l]) => dayOf(d, l, aim));
  if (!past.length) return null;
  // An easy day, or one with no planned effort, says little about strength, so look past it to the last real session.
  const since = new Date(Date.parse(now) - GAP * DAY).toISOString().slice(0, 10);
  const from = past[0].hit && (past[0].easy || !past[0].known) ? past.find((d) => d.date >= since && d.known && !d.easy) ?? past[0] : past[0];

  const last = from.weight, step = last < 30 ? 2.5 : 5, gap = from.date < since;
  const raw = (aim.share ? from.max * aim.share : weightFor(from.max, range[0] + aim.left)) * (gap ? 0.9 : 1);
  const near = (x) => Math.max(step, Math.round(x / step) * step);
  // Hitting every rep of a real session earns a bit over 1% (not on a planned easy day), so each block ends up a little heavier than the one before.
  let weight = near(raw * (from.hit && from.known && !gap && !(aim.left >= 4) ? 1.0125 : 1)), note = "";
  if (!gap && raw >= last * (from.hit ? 0.985 : 0.975) && weight <= last + step) {
    // About the same job as last time (a plan one RPE point easier falls outside this): one small step up, but only after every rep was hit and the step is small for this lift.
    // Where the step is big for the lift, extra reps earn it, or hitting every rep at this weight two sessions in a row.
    const before = past[past.indexOf(from) + 1], held = before?.weight === last && before.hit && before.known && before.date >= since;
    const ready = from.hit && from.known && (step <= last * 0.13 || from.extra || held || raw >= last + step * 0.8);
    weight = ready ? last + step : last;
    if (!ready) note = !from.hit ? "Same weight. Get every rep this time." : from.known ? "Same weight. Go for an extra rep or two." : "Same weight as last time.";
  }
  if (gap) weight = Math.min(weight, last);
  else if (weight > last + step) weight = Math.max(last + step, Math.min(weight, Math.floor((last * (range[0] <= from.low - 3 ? 1.15 : 1.1)) / step + 1e-9) * step)); // never a big jump
  // Never the weight that came up short last time, unless today asks for no more reps than were made with it.
  if (from.missed && weight >= from.missed.weight && range[0] > from.missed.reps) weight = Math.max(last, Math.ceil(from.missed.weight / step - 1) * step);
  note ||= gap ? "It's been a few weeks, so ease back in." : weight > last ? `Up ${weight - last} lb.` : weight === last ? "Same weight." : !from.hit ? "A little lighter, to get every rep." : "Lighter today, to match the plan.";
  return { weight, build: !!aim.share, note, from: { date: from.date, weight: last, reps: from.reps } };
}
