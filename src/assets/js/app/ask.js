import { h } from "./lib.js?v=4";
// A small question box. Resolves to the chosen button's value, or null when cancelled.
export const ask = (title, text, choices) => new Promise((done) => {
  let picked = null;
  const box = h("dialog", { class: "ask", "aria-label": title, onclose: () => { box.remove(); done(picked); } }, h("h3", {}, title), h("p", {}, text),
    h("div", { class: "ask-btns" }, choices.map(([value, name, bad]) => h("button", { type: "button", class: `btn small ${bad ? "danger" : "secondary"}`, onclick: () => { picked = value; box.close(); } }, name)), h("button", { type: "button", class: "link", onclick: () => box.close() }, "Cancel")));
  document.body.append(box);
  box.showModal();
});
