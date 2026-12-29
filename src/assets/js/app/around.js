// Works out how training should bend around games, tournaments and showcases. No page or database code in here, so it is easy to test.
// The rules follow what the in-season programs already tell athletes: the strength lift stays two days clear of a game,
// the primer goes the day before, and a crowded week drops the extra lift first.
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
const legs = (w) => w.kind === "field" || !/\b(upper|arms?)\b/i.test(w.title);
const BIG = { tournament: true, showcase: true };

// workouts: { id, title, kind, date, starts_on, started }. events: { id, title, kind, starts_on, ends_on }.
// decided: rows of plan_changes, { module_id, competition_id, action }. A workout Charlie already ruled on for that event isn't raised again.
// Returns [{ id, action, date, to, title, reason, event }], soonest first. action is "rest", "light" or "move".
export function aroundGames({ workouts, events, decided = [], today }) {
  const days = new Map(); // date -> the event that day; a tournament or showcase counts over a game
  for (const e of [...events].sort((a, b) => (a.starts_on < b.starts_on ? -1 : a.starts_on > b.starts_on ? 1 : a.id < b.id ? -1 : 1)))
    for (let d = e.starts_on; d <= e.ends_on; d = addDays(d, 1)) if (!days.has(d) || (BIG[e.kind] && !BIG[days.get(d).kind])) days.set(d, e);
  const taken = new Map(); // workouts per day, kept current as lifts are moved
  for (const w of workouts) taken.set(w.date, (taken.get(w.date) ?? 0) + 1);
  const fieldOn = new Set(workouts.filter((w) => w.kind === "field").map((w) => w.date));
  const ruled = new Set(decided.map((c) => `${c.module_id}|${c.competition_id}`)), lighter = new Set(decided.filter((c) => c.action === "light").map((c) => c.module_id));
  const long = (e) => e.starts_on < e.ends_on;

  // An open day two or three days ahead of the event, not today's news and not right after another event.
  const openDay = (w, event) => {
    for (const n of BIG[event.kind] ? [2] : [1, 2]) {
      const d = addDays(w.date, -n);
      if (d >= today && d >= w.starts_on && !taken.get(d) && !days.has(d) && !days.has(addDays(d, -1))) return d;
    }
    return null;
  };

  const out = [];
  for (const w of [...workouts].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    if (w.started || w.date < today) continue;
    const on = days.get(w.date), next = days.get(addDays(w.date, 1)), two = days.get(addDays(w.date, 2)), last = days.get(addDays(w.date, -1)), before = days.get(addDays(w.date, -2));
    const say = (action, event, reason, to) => {
      if (ruled.has(`${w.id}|${event.id}`) || (action === "light" && lighter.has(w.id))) return;
      if (to) { taken.set(w.date, taken.get(w.date) - 1); taken.set(to, 1); }
      out.push({ id: w.id, action, date: w.date, to: to ?? null, title: w.title, reason, event });
    };
    if (on) say("rest", on, `${on.title} is this day.`);
    else if (w.kind === "off") continue;
    else if (next && last) say("rest", next, `This day sits between ${last.title === next.title ? "two games" : `${last.title} and ${next.title}`}.`);
    else if (next) {
      if (w.kind === "primer") continue;
      const to = w.kind === "lift" ? openDay(w, next) : null;
      if (to) say("move", next, `Keeps legs fresh for ${next.title}.`, to);
      else if (w.kind === "lift" && fieldOn.has(w.date)) say("rest", next, `${next.title} is the next day, and there's field work this day too.`);
      else say("light", next, `${next.title} is the next day.`);
    } else if (last) {
      if (w.kind === "primer") continue;
      if (BIG[last.kind]) say("rest", last, `Recovery day after ${last.title}.`);
      else if (w.kind === "field" && (taken.get(w.date) ?? 0) > 1) say("rest", last, `${last.title} was the day before, so only the lift stays.`);
      else if (legs(w)) say("light", last, `${last.title} was the day before.`);
    } else if (two && BIG[two.kind] && w.kind === "lift" && legs(w)) say("light", two, `${two.title} starts in two days.`);
    else if (before && long(before) && w.kind !== "primer" && legs(w)) say("light", before, `Still recovering from ${before.title}.`);
  }
  return out;
}
