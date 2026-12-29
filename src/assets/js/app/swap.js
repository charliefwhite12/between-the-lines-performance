// Video and Swap for one exercise in a workout.
// Video plays the YouTube demo in a sheet. Swap lists exercises that train the same thing, at the same level or easier,
// so an athlete without a barbell (or a machine, or a bench) can still do the work. Swaps are saved with the workout.
import { sb, ok, h } from "./lib.js?v=4";
import { TABS, KIT_TAG, alternatives, easierTip, gear, gearText } from "./swap-rank.js?v=1";

const LIB_COLS = "id, name, category, level, equipment, primary_muscles, video_url, easier, harder";
export const FULL_COLS = "id, name, category, equipment, primary_muscles, video_url, coaching_cues, instructions, purpose, common_mistakes, easier, harder, source_name, source_url";

// ---------- The exercise library, loaded once ----------
let lib = null;
export const library = () => (lib ??= sb.from("exercises").select(LIB_COLS).eq("is_published", true).order("name").limit(1000).then(ok).catch((e) => { lib = null; throw e; }));
const full = new Map();
export const exercisesById = async (ids) => {
  const need = [...new Set(ids)].filter((id) => id && !full.has(id));
  if (need.length) for (const e of ok(await sb.from("exercises").select(FULL_COLS).in("id", need))) full.set(e.id, e);
  return new Map(ids.filter((id) => full.has(id)).map((id) => [id, full.get(id)]));
};

// ---------- Sheets ----------
const ICON = {
  play: '<path d="M8.5 5.8v12.4L18.5 12z" fill="currentColor" stroke="none"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  swap: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>', ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>', undo: '<path d="M9 7L4 12l5 5M4 12h11a5 5 0 010 10h-2"/>', next: '<path d="M9 5l7 7-7 7"/>',
};
export const svg = (name) => {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="ax-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
  return t.content.firstChild;
};
function sheet(label, ...kids) {
  const d = h("dialog", { class: "ax-sheet", "aria-label": label, onclose: () => d.remove(), onclick: (ev) => { if (ev.target === d) d.close(); } }, h("div", { class: "ax-sheet-in" }, ...kids));
  document.body.append(d);
  d.showModal();
  return d;
}
const closeBtn = (get) => h("button", { type: "button", class: "ax-round", "aria-label": "Close", onclick: () => get().close() }, svg("close"));

export const youtubeId = (url) => url?.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)?.[1] ?? null;
export const youtubeLink = (e, name) => e?.video_url || `https://www.youtube.com/results?search_query=${encodeURIComponent(`${name} exercise demo`)}`;

// The demo plays right away inside the app. With no saved video, YouTube opens on a search for the exercise.
export function playVideo(e, name) {
  const id = youtubeId(e?.video_url);
  if (!id) { window.open(youtubeLink(e, name), "_blank", "noopener"); return; }
  let d;
  d = sheet(`${name} video`,
    h("header", {}, h("div", {}, h("small", {}, "Video demo"), h("h2", {}, name)), closeBtn(() => d)),
    h("div", { class: "ax-video ax-video-live" }, h("iframe", { src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1&modestbranding=1`, title: `${name} demo`, allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin" })),
    h("a", { class: "ax-yt", href: e.video_url, target: "_blank", rel: "noopener" }, svg("ext"), "Watch on YouTube"));
}

// Swaps in tabs: Coach's choice first, then one tab per kind of equipment. onPick(exercise or null) swaps, or puts the original back.
export async function chooseSwap({ original, current, coachText, onPick }) {
  let d;
  const list = h("ul", { class: "ax-swaps", role: "tabpanel", "aria-live": "polite" }, h("li", { class: "ax-swaps-wait" }, "Finding swaps"));
  const tabs = h("div", { class: "ax-tabs", role: "tablist", "aria-label": "Equipment" });
  tabs.hidden = true;
  const back = current && current.id !== original.id
    ? h("button", { type: "button", class: "ax-swap-back", onclick: () => { d.close(); onPick(null); } }, svg("undo"), h("span", {}, "Go back to ", h("b", {}, original.name)))
    : null;
  d = sheet(`Swap ${original.name}`,
    h("header", {}, h("div", {}, h("small", {}, "Swap exercise"), h("h2", {}, current?.name ?? original.name)), closeBtn(() => d)),
    h("p", { class: "ax-swap-why" }, "Missing the equipment, or something doesn't feel right? These train the same thing and are never harder."),
    back, tabs, list,
    h("p", { class: "ax-swap-note" }, "Swaps are saved with your workout, so Charlie can see what you did."));
  let options, tip;
  try { const all = await library(); options = alternatives(original, all, { coachText }); tip = easierTip(original, all); }
  catch { list.replaceChildren(h("li", { class: "ax-swaps-wait" }, "Couldn't load swaps. Check your connection and try again.")); return; }
  if (tip) list.before(h("p", { class: "ax-swap-tip" }, h("b", {}, "Keep it, but easier"), `${tip}.`));
  const { list: all, byTab, choice, best, easier } = options;
  if (!all.length) { list.replaceChildren(h("li", { class: "ax-swaps-wait" }, tip ? "Nothing else in the library trains this the same way." : "No close swaps for this one yet. Ask Charlie in the chat.")); return; }
  const names = [["Choice", "Coach's choice"], ...TABS.filter(([t]) => byTab.get(t)?.length)];
  let want = "Choice";
  const row = (c, i, why) => h("li", { style: `--i:${i}` }, h("button", { type: "button", class: `ax-swap${c.id === current?.id ? " on" : ""}`, "aria-current": c.id === current?.id ? "true" : null, onclick: () => { d.close(); onPick(c); } },
    h("span", { class: "ax-swap-kit", "data-kit": gear(c) }, KIT_TAG[gear(c)]),
    h("span", {}, why ? h("i", { class: "ax-swap-eyebrow pick" }, why) : null, h("b", {}, c.name), h("small", {}, easier.has(c.id) ? `Easier, ${gearText(c).toLowerCase()}` : gearText(c))),
    svg("next")));
  const draw = () => {
    tabs.replaceChildren(...names.map(([k, text]) => h("button", { type: "button", role: "tab", "aria-selected": String(k === want), class: k === "Choice" ? "ax-tab-choice" : null,
      onclick: (ev) => { want = k; draw(); ev.currentTarget?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" }); } }, text)));
    tabs.hidden = false;
    list.replaceChildren(...(want === "Choice"
      ? choice.map(({ c, why }, i) => row(c, i, why))
      : byTab.get(want).map((c, i) => row(c, i, best.has(c.id) ? "Coach's choice" : null))));
  };
  draw();
}

// ---------- Remembering swaps ----------
// Kept on this phone right away and saved with the workout, so they follow the athlete to any device.
const key = (moduleId) => `btl-swaps-${moduleId}`;
export function savedSwaps(moduleId, fromServer) {
  let here = {};
  try { here = JSON.parse(localStorage.getItem(key(moduleId)) ?? "{}"); } catch {}
  return { ...(fromServer ?? {}), ...here };
}
export function rememberSwaps(moduleId, swaps) {
  try { Object.keys(swaps).length ? localStorage.setItem(key(moduleId), JSON.stringify(swaps)) : localStorage.removeItem(key(moduleId)); } catch {}
}
export const swapNote = (e) => (e ? `Swapped for ${e.name}` : null);
