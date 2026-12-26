// Checks the athlete graphs and the suggested weights. Run with: node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { allRows, isLift, liftGraphs, liftProgress } from "../src/assets/js/app/progress.js";
import { suggestWeight } from "../src/assets/js/app/weights.js";

const sets = (performed_on, prescribed, rows, more = {}) => rows.map(([load_lbs, reps], i) => ({ exercise_id: "x", exercise_name: "Barbell Bench Press", performed_on, set_number: i + 1, load_lbs: String(load_lbs), reps, rpe: null, completed: true, notes: null, prescribed, ...more }));
const times = (n, load, reps) => Array.from({ length: n }, () => [load, reps]);

test("a graph shows the heaviest set of each day and the max from the latest day", () => {
  const [g] = liftGraphs([...sets("2026-12-21", "4 x 6 @ RPE 8", times(3, 110, 6)), ...sets("2026-12-14", "3 x 8 @ RPE 7", [[95, 8], [100, 8]])]);
  assert.deepEqual(g, { name: "Barbell Bench Press", days: [["2026-12-14", 100], ["2026-12-21", 110]], max: 132 });
  assert.equal(liftGraphs(sets("2026-12-21", null, [[110, 8]]))[0].max, 139);
});
test("a swapped set belongs to the exercise that was done", () => {
  const swapped = sets("2026-12-21", "4 x 6 @ RPE 8", times(2, 50, 6), { notes: "Swapped for Dumbbell Bench Press" }), planned = sets("2026-12-14", "3 x 8 @ RPE 7", times(3, 100, 8));
  assert.deepEqual(liftGraphs([...swapped, ...planned]).map((g) => [g.name, g.days.length]), [["Dumbbell Bench Press", 1], ["Barbell Bench Press", 1]]);
  assert.equal(isLift(swapped[0], { id: "x", name: "Barbell Bench Press" }), false);
  assert.equal(isLift(swapped[0], { id: "y", name: "Dumbbell Bench Press" }), true);
  assert.equal(liftProgress([...planned, ...swapped]), null); // one day each, so no false drop on the coach's side
});
test("yards and seconds are never read as reps, and typos stay out", () => {
  assert.equal(liftGraphs(sets("2026-12-21", "4 x 10 yd @ Heavy", [[200, null]]))[0].max, null);
  assert.deepEqual(liftGraphs([...sets("2026-12-21", null, [[110, 0], [9999, 5]])]), []);
});
test("a history longer than one page is read to the end", async () => {
  const all = Array.from({ length: 2500 }, (_, i) => i);
  assert.equal((await allRows(async (a, b) => all.slice(a, b + 1))).length, 2500);
  assert.equal((await allRows(async (a, b) => all.slice(0, 2000).slice(a, b + 1))).length, 2000);
});

const next = (reps, load, logs, now = "2026-12-24") => suggestWeight({ reps, load, now }, logs);
test("hitting every rep moves the weight up", () => {
  assert.equal(next("5", "RPE 8", sets("2026-12-17", "3 x 5 @ RPE 7", times(3, 100, 5))).weight, 105);
});
test("missed reps never move the weight up", () => {
  assert.ok(next("8", "RPE 8", sets("2026-12-17", "3 x 8 @ RPE 8", times(3, 185, 6))).weight <= 185);
});
test("a weight that came up short last time is not suggested again for more reps", () => {
  const logs = sets("2026-12-17", "3 x 5 @ RPE 7", [[495, 5], [505, 5], [525, 4]]);
  assert.equal(next("5", "RPE 8", logs).weight, 520);
  assert.ok(next("3", "RPE 8", logs).weight >= 525); // fewer reps than were made with it
});
test("small lifts still climb when every rep is hit two sessions in a row", () => {
  const plan = "3 x 10 @ RPE 8", one = sets("2026-12-10", plan, times(3, 30, 10)), two = sets("2026-12-17", plan, times(3, 30, 10));
  assert.equal(next("10", "RPE 8", two).weight, 30);
  assert.equal(next("10", "RPE 8", [...one, ...two]).weight, 35);
  assert.equal(next("10-12", "RPE 8", sets("2026-12-17", "3 x 10-12 @ RPE 8", times(3, 30, 12))).weight, 35); // top of the range
});
test("sets that were never checked off don't drive the suggestion", () => {
  assert.equal(next("5", "RPE 8", [...sets("2026-12-17", "3 x 5 @ RPE 7", times(3, 100, 5)), ...sets("2026-12-18", "3 x 5 @ RPE 7", [[300, 5]], { completed: false })]).weight, 105);
});
