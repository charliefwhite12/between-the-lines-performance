// One look for every date: month, day and year menus that match the other drop-downs.
import { h, field, options, fmt } from "./lib.js?v=3";

const two = (n) => String(n).padStart(2, "0");
const thisYear = new Date().getFullYear();

// `el` goes on the page. value() is YYYY-MM-DD, or "" until all three are picked.
// `years` is the list to offer. `weekday` adds a small line with the day of the week. `changed` hears every pick.
export function dateField(label, value = "", { years = [-1, 0, 1, 2].map((n) => String(thisYear + n)), weekday = true, changed } = {}) {
  const [y = "", m = "", d = ""] = (value || "").split("-");
  const list = y && !years.includes(y) ? [y, ...years] : years;
  const menu = (name, items, v) => h("select", { required: true, "aria-label": `${label}, ${name.toLowerCase()}` }, options([["", name], ...items], v));
  const month = menu("Month", Array.from({ length: 12 }, (_, i) => [two(i + 1), new Date(2000, i, 1).toLocaleDateString(undefined, { month: "short" })]), m), year = menu("Year", list, y), day = menu("Day", [], "");
  // Only days that month really has. A picked day that no longer exists has to be picked again.
  const fill = (keep) => { const n = new Date(Date.UTC(Number(year.value) || 2000, Number(month.value) || 1, 0)).getUTCDate(); day.replaceChildren(...options([["", "Day"], ...Array.from({ length: n }, (_, i) => [two(i + 1), String(i + 1)])], Number(keep) <= n ? keep : "")); };
  const read = () => (year.value && month.value && day.value ? `${year.value}-${month.value}-${day.value}` : "");
  const name = weekday ? h("small", { class: "hint", "aria-live": "polite" }) : null, say = () => { if (name) name.textContent = read() ? fmt(read(), { weekday: "long" }) : "Pick a month, day and year"; };
  fill(d); say();
  const el = field(label, month);
  el.append(h("div", { class: "datepick" }, month, day, year), ...(name ? [name] : []));
  el.addEventListener("change", (e) => { if (e.target !== day) fill(day.value); say(); changed?.(read()); });
  return { el, value: read };
}
// Newest first, starting at age 5.
export const birthday = (label, value, changed) => dateField(label, value, { years: Array.from({ length: 96 }, (_, i) => String(thisYear - 5 - i)), weekday: false, changed });
