// Checks the athlete's swaps, warm-ups and set order. Run with: node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { alternatives, easierTip } from "../src/assets/js/app/swap-rank.js";
import { themeOf, warmup, THEMES } from "../src/assets/js/app/warmup-plan.js";
import { dashed } from "../src/assets/js/app/phone.js";
import { nextSet, howTo } from "../src/assets/js/app/order.js";

const ex = (name, level, equipment, primary_muscles, more = {}) => ({ id: name, name, level, equipment, primary_muscles, category: "strength", ...more });
const LIB = [
  ex("Back Squat", "advanced", ["Barbell", "Rack"], ["Quads", "Glutes"], { easier: "Goblet Squat", harder: "Pause Back Squat" }),
  ex("Pause Back Squat", "advanced", ["Barbell", "Rack"], ["Quads", "Glutes"]), ex("Zercher Squat", "advanced", ["Barbell"], ["Quads", "Glutes"]), ex("Barbell Front Squat", "intermediate", ["Barbell", "Rack"], ["Quads"], { easier: "Goblet Squat" }),
  ex("Goblet Squat", "beginner", ["Dumbbell"], ["Quads", "Glutes"], { easier: "Squat to a box", harder: "Dumbbell Front Squat" }), ex("Dumbbell Front Squat", "intermediate", ["Dumbbells"], ["Quads"]), ex("Leg Press", "beginner", ["Leg press machine"], ["Quads"]),
  ex("Barbell Bench Press", "intermediate", ["Barbell", "Bench"], ["Chest"]),
  ex("Pull-Up", "intermediate", ["Pull-up bar"], ["Lats"], { easier: "Band-Assisted Pull-Up", harder: "Add weight" }), ex("Band-Assisted Pull-Up", "beginner", ["Pull-up bar", "Band"], ["Lats"]), ex("Lat Pulldown", "beginner", ["Cable machine"], ["Lats"], { harder: "Pull-Up" }),
];
const by = (name) => LIB.find((e) => e.name === name), names = (name, o) => alternatives(by(name), LIB, o).list.map((e) => e.name);

test("a swap is the same movement and never harder", () => {
  assert.deepEqual(names("Back Squat").sort(), ["Barbell Front Squat", "Dumbbell Front Squat", "Goblet Squat", "Leg Press"]);
  assert.deepEqual(names("Goblet Squat"), ["Leg Press"]);
  assert.deepEqual(names("Lat Pulldown"), ["Band-Assisted Pull-Up"]);
  assert.equal(names("Pull-Up")[0], "Band-Assisted Pull-Up");
  assert.ok(alternatives(by("Back Squat"), LIB).easier.has("Goblet Squat"));
});
test("the coach's own written alternative is always offered first", () => assert.equal(names("Goblet Squat", { coachText: "Back Squat" })[0], "Back Squat"));
test("a written easier version shows only when it isn't another exercise", () => {
  assert.equal(easierTip(by("Goblet Squat"), LIB), "Squat to a box");
  assert.equal(easierTip(by("Back Squat"), LIB), null);
});

const rows = (...muscles) => muscles.map((m) => ({ exercises: { primary_muscles: [m] } }));
test("the warm-up matches the day", () => {
  assert.equal(themeOf({ kind: "lift", title: "Lower Body A" }, rows("Chest")), "lower");
  assert.equal(themeOf({ kind: "lift", title: "Arms" }, rows("Triceps", "Biceps", "Triceps", "Abs")), "upper");
  assert.equal(themeOf({ kind: "lift", title: "Short Lift 1" }, rows("Quads", "Chest", "Hamstrings", "Lats")), "full");
  assert.equal(themeOf({ kind: "field", title: "Speed" }, rows("Quads")), "speed");
  assert.equal(themeOf({ kind: "off", title: "Active Recovery" }, rows("Quads")), null);
});
test("every warm-up has five different moves, holds all day and changes the next", () => {
  for (const theme of Object.keys(THEMES)) for (const mode of ["place", "move"]) for (let d = 1; d < 29; d++) {
    const date = `2027-01-${String(d).padStart(2, "0")}`, w = warmup(theme, mode, date);
    assert.equal(w.length, 5, `${theme} ${mode} ${date}`);
    assert.equal(new Set(w.map((m) => m.name)).size, 5);
  }
  assert.deepEqual(warmup("upper", "place", "2027-01-05"), warmup("upper", "place", "2027-01-05"));
  assert.notDeepEqual(warmup("upper", "place", "2027-01-05"), warmup("upper", "place", "2027-01-06"));
});

const item = (block, ...done) => ({ block, sets: done });
test("supersets go round by round, and the next block waits", () => {
  const at = (...items) => nextSet(items);
  assert.deepEqual(at(item("A", 0, 0), item("B", 0, 0), item("B", 0, 0)), [0, 0]);
  assert.deepEqual(at(item("A", 1, 1), item("B", 1, 0), item("B", 0, 0)), [2, 0]);
  assert.deepEqual(at(item("A", 1, 1), item("B", 1, 0), item("B", 1, 0)), [1, 1]);
  assert.deepEqual(at(item("A", 1, 1), item("B", 1, 1), item("B", 1, 1, 0)), [2, 2]);
  assert.equal(at(item("A", 1), item("B", 1)), null);
});
test("each block says how to do it", () => {
  assert.deepEqual(howTo(["A"], [3]), { kind: null, text: null });
  assert.deepEqual(howTo(["B1", "B2"], [3, 3]), { kind: "Superset", text: "One set of B1, then B2. Repeat for 3 rounds." });
  assert.deepEqual(howTo(["C1", "C2", "C3"], [2, 2, 2]), { kind: "Circuit", text: "One set of C1, C2, then C3. Repeat for 2 rounds." });
  assert.equal(howTo(["B1", "B2"], [1, 1]).text, "One set of B1, then B2.");
  assert.equal(howTo(["D1", "D2"], [2, 3]).text, "One set of D1, then D2. Repeat until every set is done.");
});

test("phone numbers get their dashes, foreign ones stay as written", () => {
  for (const [typed, want] of [["2015550134", "201-555-0134"], ["(201) 555-0134", "201-555-0134"], ["12015550134", "1-201-555-0134"], ["+1 201 555 0134", "1-201-555-0134"], ["2015", "201-5"], ["201-", "201"], ["", ""], [null, ""], ["+44 20 7946 0958", "+44 20 7946 0958"], ["201-555-0134 x12", "201-555-0134 x12"], ["201555013499", "201555013499"]]) assert.equal(dashed(typed), want);
});
