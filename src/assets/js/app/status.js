// Works out the one line shown next to each athlete on the coach's list. No page or database code in here, so it is easy to test.
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
const fmt = (iso) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
// Says how close or how far a date is, in words: "yesterday", "12 days ago, Dec 11", "in 3 days, Dec 26".
const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const ago = (d, now) => { const n = gap(d, now); return n === 1 ? "yesterday" : n > 1 ? `${n} days ago, ${fmt(d)}` : fmt(d); };
const inDays = (d, now) => { const n = gap(now, d); return n === 1 ? "tomorrow" : `in ${n} days, ${fmt(d)}`; };
const monday = (d) => addDays(d, -((new Date(d).getUTCDay() + 6) % 7));
const latest = (list) => list.reduce((a, b) => (b > a ? b : a), "");

// sessions: every planned workout, { id, date, kind, published }. days: dates the athlete trained or sent a message.
// since: the date the account was made. The color of a "last active" line only depends on that date:
// green for the last 3 days, yellow for 4 to 7 days, red for over a week. Never active yet is yellow, then red after a week.
// never: true until the athlete has trained or sent a message.
export function athleteStatus({ sessions, days, paused, since, now }) {
  if (paused) return { text: "Paused", never: false, tone: "" };
  const last = latest(days), never = !last, idle = (last || since || now) < addDays(now, -7), tone = idle ? "bad" : last >= addDays(now, -3) ? "good" : "warn", active = last === now ? "Active today" : last ? `Last active ${ago(last, now)}` : "Not active yet";
  const live = sessions.filter((s) => s.published), warn = (text) => (last && idle ? { text: `${active}. ${text}`, never, tone: "bad" } : { text, never, tone: "warn" });
  if (!live.length) return warn(sessions.length ? "Program not published yet" : "No program yet");
  const end = latest(live.map((s) => s.date));
  if (end < now) return warn(`Program ended ${fmt(end)}`);
  if (end <= addDays(now, 7)) return warn(end === now ? "Program ends today" : `Program ends ${inDays(end, now)}`);
  return { text: active, never, tone };
}

// Teams A to Z with "no team" last, then last names A to Z inside each team. Jr, Sr, II and so on don't count as a last name.
const lastFirst = (x) => {
  const words = (x.full_name || x.email || "").trim().replace(/,/g, " ").split(/\s+/), end = words.length > 2 && /^(jr|sr|ii|iii|iv|v)\.?$/i.test(words.at(-1)) ? -2 : -1;
  return [words.at(end), words.join(" ")];
};
export function byTeam(a, b) {
  const az = (x, y) => x.localeCompare(y, undefined, { sensitivity: "base", numeric: true }), [la, na] = lastFirst(a), [lb, nb] = lastFirst(b);
  return !a.team - !b.team || az(a.team ?? "", b.team ?? "") || az(la, lb) || az(na, nb);
}

// This week's finished and planned workouts, Monday to Sunday. Recovery days don't count.
export function weekCount({ sessions, done, now }) {
  const from = monday(now), to = addDays(from, 6), week = sessions.filter((s) => s.published && s.kind !== "off" && s.date >= from && s.date <= to);
  return { done: week.filter((s) => done.has(s.id)).length, all: week.length };
}
