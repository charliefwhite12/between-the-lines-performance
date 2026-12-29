// The warm-up at the top of every workout: five short moves that match the day, in place or on the move.
// What's checked off is saved with the workout. It never holds the lifting up, so an athlete can skip it.
import { h } from "./lib.js?v=4";
import { THEMES, themeOf, warmup } from "./warmup-plan.js?v=1";

const MODES = [["place", "In place"], ["move", "On the move"]];
export const warmupName = (session, rows) => { const t = themeOf(session, rows); return t ? `${THEMES[t]} warm-up` : null; };

// saved: { mode, done: [names] } from last time. save(next) keeps it. demo(name) plays a library video. note: the coach's own warm-up line.
export function warmupCard({ session, rows, date, saved, save, demo, note, readOnly, icon, open }) {
  const theme = themeOf(session, rows);
  if (!theme) return null;
  let mode = saved?.mode === "move" ? "move" : "place", done = new Set(saved?.date === date ? saved.done : []);
  const list = h("ul", { class: "ax-wu" }), count = h("span", { class: "ax-sum" });
  const tabs = h("div", { class: "ax-seg", role: "group", "aria-label": "Kind of warm-up" }, MODES.map(([id, name]) => h("button", { type: "button", "data-mode": id, onclick: () => { if (mode === id) return; mode = id; done = new Set(); keep(); draw(true); } }, name)));
  const body = h("div", { class: "ax-wu-body", id: "ax-warmup" }, readOnly ? null : tabs, list, note ? h("p", { class: "ax-wu-note" }, h("b", {}, "From your coach"), note) : null);
  const toggle = h("button", { type: "button", class: "ax-block-top", "aria-controls": "ax-warmup", onclick: () => show(body.hidden) }, h("span", {}, h("b", {}, `${THEMES[theme]} warm-up`), h("small", {}, "About 5 minutes")), count, icon("down"));
  const el = h("section", { class: "ax-block ax-warm" }, h("h2", { class: "ax-block-h" }, toggle), body);
  const show = (want) => { body.hidden = !want; toggle.setAttribute("aria-expanded", String(want)); el.classList.toggle("open", want); };
  const keep = () => { if (!readOnly) save({ mode, date, done: [...done] }); };
  function draw(fresh) {
    const moves = warmup(theme, mode, date), n = moves.filter((m) => done.has(m.name)).length;
    for (const b of tabs.children) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    count.textContent = n ? (n === moves.length ? "Done" : `${n} of ${moves.length}`) : "";
    el.classList.toggle("fin", n === moves.length);
    if (!fresh && list.children.length) { [...list.children].forEach((li, i) => li.querySelectorAll("[aria-pressed]").forEach((b) => b.setAttribute("aria-pressed", String(done.has(moves[i].name))))); return; }
    list.replaceChildren(...moves.map((m) => h("li", {},
      h("button", { type: "button", class: "ax-wu-move", "aria-pressed": String(done.has(m.name)), disabled: readOnly, onclick: (ev) => {
        done.has(m.name) ? done.delete(m.name) : done.add(m.name); keep(); draw();
        if (moves.every((x) => done.has(x.name))) setTimeout(() => { if (moves.every((x) => done.has(x.name)) && el.contains(ev.target)) show(false); }, 450);
      } }, h("span", { class: "ax-check", "aria-hidden": "true", "aria-pressed": String(done.has(m.name)) }, icon("check")), h("span", {}, h("b", {}, m.name), h("small", {}, m.dose))),
      m.demo ? h("button", { type: "button", class: "ax-round", "aria-label": `${m.name} video`, onclick: () => demo(m.demo) }, icon("play")) : null)));
  }
  draw(true); show(open);
  return { el, collapse: () => show(false) };
}
