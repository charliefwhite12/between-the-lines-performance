// The order a workout is done in. No page or database code in here, so it is easy to test.

// items: every exercise in order, { block, sets: [done or not] }. Blocks go one at a time. Inside a superset it's one set of each
// exercise per round. Returns [exercise, set], both counted from 0, or null when everything is done.
export function nextSet(items) {
  for (const block of new Set(items.map((x) => x.block))) {
    const mine = items.map((x, i) => [x, i]).filter(([x]) => x.block === block), rounds = Math.max(...mine.map(([x]) => x.sets.length));
    for (let n = 0; n < rounds; n++) for (const [x, i] of mine) if (n < x.sets.length && !x.sets[n]) return [i, n];
  }
  return null;
}

// tags: ["B1", "B2"], sets: how many sets each one has.
export function howTo(tags, sets) {
  if (tags.length < 2) return { kind: null, text: null };
  const order = `One set of ${tags.slice(0, -1).join(", ")}, then ${tags.at(-1)}.`, same = sets.every((n) => n === sets[0]);
  return { kind: tags.length === 2 ? "Superset" : "Circuit", text: !same ? `${order} Repeat until every set is done.` : sets[0] > 1 ? `${order} Repeat for ${sets[0]} rounds.` : order };
}
