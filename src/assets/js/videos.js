// The free exercise video page. Anyone can open it: it reads only the name, type, equipment, muscles and video link
// of published exercises, and nothing about any athlete. A link such as videos.html#<exercise id> opens that video.
import { CONFIG } from "./config.js?v=3";

const $ = (id) => document.getElementById(id);
const stage = $("stage"), list = $("list"), kinds = $("kinds"), count = $("count"), q = $("q");
const h = (tag, props, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const youtubeId = (url) => url?.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)?.[1] ?? null;
const ORDER = ["strength", "power", "core", "speed", "agility", "conditioning", "mobility", "recovery"];

let all = [], kind = "all";

function show() {
  const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  const found = all.filter((e) => (kind === "all" || e.category === kind) && words.every((w) => e.text.includes(w)));
  list.replaceChildren(...found.map((e) => e.row));
  count.textContent = found.length ? `${found.length} ${found.length === 1 ? "video" : "videos"}` : "No videos match. Try another word or choose All.";
}

function play(id, scroll) {
  const e = all.find((x) => x.id === id);
  if (!e) return;
  for (const x of all) x.link.toggleAttribute("aria-current", x === e);
  const frame = h("iframe", { title: `${e.name} demo`, allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowFullscreen: true, referrerPolicy: "strict-origin-when-cross-origin", src: `https://www.youtube-nocookie.com/embed/${e.video}?autoplay=1&rel=0&playsinline=1` });
  stage.replaceChildren(
    h("div", { className: "vid-frame" }, frame),
    h("h2", {}, e.name),
    h("p", {}, [e.primary_muscles?.join(", "), e.equipment?.length ? `Uses ${e.equipment.join(", ").toLowerCase()}` : "No equipment"].filter(Boolean).join(". ") + "."),
    h("a", { href: e.video_url, target: "_blank", rel: "noopener" }, "Open on YouTube"));
  stage.hidden = false;
  if (scroll) stage.scrollIntoView({ block: "start" });
}
const fromAddress = () => play(location.hash.slice(1), true);

async function start() {
  count.textContent = "Loading the videos";
  try {
    const r = await fetch(`${CONFIG.supabaseUrl}/rest/v1/exercises?select=id,name,category,equipment,primary_muscles,video_url&video_url=not.is.null&order=name`, { headers: { apikey: CONFIG.supabasePublishableKey } });
    if (!r.ok) throw new Error(r.status);
    all = (await r.json()).map((e) => ({ ...e, video: youtubeId(e.video_url) })).filter((e) => e.video);
  } catch {
    count.replaceChildren("The videos didn't load. Check your connection. ", h("button", { type: "button", className: "vid-retry", onclick: start }, "Try again"));
    return;
  }
  for (const e of all) {
    e.text = [e.name, e.category, ...(e.equipment ?? []), ...(e.primary_muscles ?? [])].join(" ").toLowerCase();
    e.link = h("a", { href: `#${e.id}` }, h("strong", {}, e.name), h("small", {}, (e.primary_muscles ?? []).slice(0, 3).join(", ")));
    // Picking the video that is already open plays it again; the address wouldn't change, so nothing else would happen.
    e.link.addEventListener("click", () => { if (location.hash === `#${e.id}`) play(e.id, true); });
    e.row = h("li", {}, e.link);
  }
  const used = new Set(all.map((e) => e.category));
  kinds.replaceChildren(...["all", ...ORDER.filter((k) => used.has(k))].map((k) => {
    const b = h("button", { type: "button", textContent: cap(k), onclick: () => { kind = k; for (const x of kinds.children) x.setAttribute("aria-pressed", x === b); show(); } });
    b.setAttribute("aria-pressed", k === kind);
    return b;
  }));
  show();
  if (location.hash) fromAddress();
}
q.addEventListener("input", show);
addEventListener("hashchange", fromAddress);
start();
