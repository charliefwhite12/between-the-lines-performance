import test from "node:test";
import assert from "node:assert/strict";
import { aroundGames } from "../src/assets/js/app/around.js";
import { tracksOf, fillYear, dated, seasonGuess, nextMonday } from "../src/assets/js/app/year.js";

// 2027-03-01 is a Monday. The in-season week: strength, speed, upper, starts, primer.
const week = (mon = "2027-03-01") => [["Mon", "In-Season Strength", "lift", 0], ["Tue", "Speed Touch", "field", 1], ["Wed", "In-Season Upper Body", "lift", 2], ["Thu", "Quick Starts", "field", 3], ["Fri", "Primer Lift", "primer", 4]]
  .map(([id, title, kind, n]) => ({ id: `${mon}${id}`, title, kind, date: new Date(Date.parse(mon) + n * 864e5).toISOString().slice(0, 10), starts_on: "2027-02-22", started: false }));
const ev = (kind, starts_on, ends_on = starts_on, title = kind, id = title) => ({ id, kind, title, starts_on, ends_on });
const run = (events, extra = {}) => aroundGames({ workouts: week(), events, today: "2027-02-22", ...extra }).map((c) => `${c.id.slice(10)} ${c.action}${c.to ? ` ${c.to}` : ""}`);

test("nothing planned, nothing suggested", () => assert.deepEqual(run([]), []));
test("a Saturday game leaves the in-season week alone", () => assert.deepEqual(run([ev("game", "2027-03-06")]), []));
test("a Tuesday game: the strength lift moves to an open day, game day comes off", () => assert.deepEqual(run([ev("game", "2027-03-02")]), ["Mon move 2027-02-28", "Tue rest"]));
test("three games in a week: work between two games comes off, the primer too", () => assert.deepEqual(run([ev("game", "2027-03-02", undefined, "A"), ev("game", "2027-03-04", undefined, "B"), ev("game", "2027-03-06", undefined, "C")]), ["Mon move 2027-02-28", "Tue rest", "Wed rest", "Thu rest", "Fri rest"]));
test("the Monday after a weekend tournament is recovery, and Tuesday is lighter", () => assert.deepEqual(run([ev("tournament", "2027-02-27", "2027-02-28")]), ["Mon rest", "Tue light"]));
test("a Friday showcase: legs back off, upper body two days out stays", () => assert.deepEqual(run([ev("showcase", "2027-03-05")]), ["Thu light", "Fri rest"]));
test("no open day: lighter instead of moved", () => assert.deepEqual(run([ev("game", "2027-03-02")], { today: "2027-03-01" }), ["Mon light", "Tue rest"]));
test("field work and a lift the day before: the lift comes off, the field work is lighter", () => {
  const workouts = [{ id: "f", title: "Acceleration", kind: "field" }, { id: "l", title: "Lower Body A", kind: "lift" }].map((w) => ({ ...w, date: "2027-03-01", starts_on: "2027-03-01" }));
  assert.deepEqual(aroundGames({ workouts, events: [ev("game", "2027-03-02")], today: "2027-02-20" }).map((c) => c.id + c.action), ["flight", "lrest"]);
});
test("a decision isn't raised again, and started workouts are left alone", () => {
  assert.deepEqual(run([ev("game", "2027-03-02")], { decided: [{ module_id: "2027-03-01Mon", competition_id: "game", action: "keep" }] }), ["Tue rest"]);
  assert.deepEqual(aroundGames({ workouts: week().map((w) => ({ ...w, started: true })), events: [ev("game", "2027-03-02")], today: "2027-02-22" }), []);
});

const T = [["High School 1: Reset", 6], ["High School 2: Base", 8], ["High School 3: Max", 8], ["High School 4: Speed", 8], ["High School 5: Power", 6], ["High School 6: Pre-Season", 4], ["High School 7: In-Season", 12], ["Close Friends: Split", 4]].map(([title, weeks], i) => ({ id: String(i + 1), title, weeks }));
test("tracks are found by name and number", () => { const { tracks, rest } = tracksOf(T); assert.equal(tracks.length, 1); assert.equal(tracks[0].weeks, 52); assert.deepEqual(rest.map((r) => r.id), ["8"]); });
test("a year from January puts the season on its start date and has no gaps", () => {
  const start = nextMonday("2026-12-29"), season = seasonGuess("2026-12-29"), plan = dated(fillYear(tracksOf(T).tracks[0], start, season), start);
  assert.equal(start, "2027-01-04"); assert.equal(season, "2027-03-01");
  assert.equal(plan.find((p) => p.id === "7").starts_on, "2027-03-01");
  assert.deepEqual(plan.map((p) => `${p.id}:${p.from}+${p.weeks}`), ["5:1+4", "6:1+4", "7:1+12", "1:1+6", "2:1+8", "3:1+8", "4:1+8", "5:1+2"]);
  assert.equal(plan.reduce((n, p) => n + p.weeks, 0), 52);
});
test("joining mid pre-season keeps the taper", () => assert.deepEqual(fillYear(tracksOf(T).tracks[0], "2027-02-15", "2027-03-01", 4), [{ id: "6", from: 3, weeks: 2 }, { id: "7", from: 1, weeks: 2 }]));
