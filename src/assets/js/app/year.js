// Lines programs up into a full year. No page or database code in here, so it is easy to test.
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
export const mondayOf = (iso) => addDays(iso, -((new Date(iso).getUTCDay() + 6) % 7));
export const nextMonday = (iso) => (mondayOf(iso) === iso ? iso : addDays(mondayOf(iso), 7));

// Programs named "High School 1: ...", "High School 2: ..." belong together, in that order. The last one is the season itself.
// templates: { id, title, weeks }. Returns { tracks: [{ name, weeks, blocks }], rest: [templates that stand alone] }.
export function tracksOf(templates) {
  const found = new Map(), rest = [];
  for (const t of templates) {
    const m = t.title.match(/^(.+?)\s+(\d{1,2}):\s*(.+)$/);
    if (m && t.weeks) found.set(m[1], [...(found.get(m[1]) ?? []), { ...t, n: Number(m[2]), short: m[3] }]); else rest.push(t);
  }
  const tracks = [];
  for (const [name, blocks] of found) {
    if (blocks.length < 2) { rest.push(...blocks); continue; }
    blocks.sort((a, b) => a.n - b.n);
    tracks.push({ name, blocks, weeks: blocks.reduce((n, b) => n + b.weeks, 0) });
  }
  return { tracks, rest };
}

// First Monday in March, this year or next: when the season usually starts.
export function seasonGuess(today) {
  const y = Number(today.slice(0, 4)), of = (year) => nextMonday(`${year}-03-01`);
  return addDays(of(y), 84) > today ? of(y) : of(y + 1);
}

// Fills `total` weeks from `start` so the track's last program begins the week the season does, and everything else falls into place around it.
// Joining partway through a program begins at its week 1 and leaves off the end. The pre-season and the season keep their last weeks instead, because that's where the taper and the playoffs are.
// Returns slots: { id, from, weeks }.
export function fillYear(track, start, season, total = 52) {
  const all = track.weeks, lead = all - track.blocks.at(-1).weeks, gap = Math.round((Date.parse(mondayOf(start)) - Date.parse(mondayOf(season))) / 6048e5);
  let at = (((lead + gap) % all) + all) % all, i = 0;
  while (at >= track.blocks[i].weeks) { at -= track.blocks[i].weeks; i++; }
  const slots = [];
  for (let left = total; left > 0; i = (i + 1) % track.blocks.length, at = 0) {
    const b = track.blocks[i], weeks = Math.min(b.weeks - at, left);
    slots.push({ id: b.id, from: at && i >= track.blocks.length - 2 ? at + 1 : 1, weeks });
    left -= weeks;
  }
  return slots;
}

// Adds first and last days to slots laid end to end from `start`.
export function dated(slots, start) {
  let day = start;
  return slots.map((s) => { const out = { ...s, starts_on: day, ends_on: addDays(day, s.weeks * 7 - 1) }; day = addDays(day, s.weeks * 7); return out; });
}
