import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm";
import { CONFIG } from "../config.js?v=3";

// The session lives in this tab only, so closing the tab signs the person out.
export const sb = createClient(CONFIG.supabaseUrl, CONFIG.supabasePublishableKey, {
  auth: { persistSession: true, storage: window.sessionStorage, storageKey: "btl-auth", autoRefreshToken: true, detectSessionInUrl: false },
});

// Calls the accounts service (invites, setup, sign-in).
export const account = (action, body) => service("accounts", action, body);
// Calls the consent form service (sending, showing and signing the form).
export const forms = (action, body) => service("forms", action, body);
async function service(name, action, body = {}) {
  const { data } = await sb.auth.getSession();
  let res;
  try {
    res = await fetch(`${CONFIG.supabaseUrl}/functions/v1/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: CONFIG.supabasePublishableKey,
        ...(data.session && { Authorization: `Bearer ${data.session.access_token}` }),
      },
      body: JSON.stringify({ action, ...body }),
    });
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.message ?? "Something went wrong. Try again."), { status: res.status, retryAfter: out.retry_after });
  return out;
}
export const useSession = ({ access_token, refresh_token }) => sb.auth.setSession({ access_token, refresh_token }).then(ok);

// Unwraps a database reply or throws a readable error.
export function ok({ data, error }) {
  if (error) {
    console.error(error);
    throw new Error(error.code === "P0001" ? error.message : error.code === "23505" ? "That already exists." : error.code === "23503" ? "That's still used in a program, so it can't be removed." : "That didn't save or load. Try again.");
  }
  return data;
}

// Builds page elements. Text is always inserted as text, never as HTML.
// Keeps small words and numbers with the word they belong to, so a line never ends on "the" or leaves one word behind.
const PROSE = new Set(["p", "small", "span", "strong", "b", "i", "li", "dd", "h1", "h2", "h3", "h4", "summary", "blockquote"]);
const SMALL = /(^|[\s(])((?:an?|the|of|to|in|on|at|by|for|and|or|with|from|your|our|is|are|as|if|it|we|you|I|its|their|no|not|than|be|Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec|week|day|\d[\d,.]*)) (?=\S{1,14}(?:\s|$))/gi;
const tidy = (t) => (/\S \S+ \S/.test(t) ? t.replace(SMALL, "$1$2\u00a0").replace(SMALL, "$1$2\u00a0").replace(/(\S{1,9}) (\S{1,9})$/, "$1\u00a0$2") : t);
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x != null && x !== false).map((x) => (typeof x === "string" && PROSE.has(tag) ? tidy(x) : x)));
  if (tag === "select" && props?.value != null) el.value = props.value;
  return el;
}
let uid = 0;
export function field(label, input) {
  input.id ||= `f${++uid}`;
  return h("div", { class: "field" }, h("label", { for: input.id }, label), input);
}
export const options = (list, value) => list.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h("option", { value: v, selected: v === value }, t); });

let toastTimer;
export function toast(text, bad) {
  const el = document.getElementById("toast");
  el.textContent = text;
  el.className = `toast show${bad ? " bad" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = "toast"), bad ? 6000 : 2500);
}
// Runs an action from a button or form: blocks double taps and reports errors.
export const act = (fn) => async (event) => {
  event?.preventDefault?.();
  const el = event?.currentTarget;
  const btn = el?.tagName === "FORM" ? el.querySelector("button[type=submit]") : el?.tagName === "BUTTON" ? el : null;
  if (el?.tagName === "FORM" && !el.reportValidity()) return;
  if (btn) btn.disabled = true;
  try { await fn(el); } catch (e) { toast(e.message, true); } finally { if (btn) btn.disabled = false; }
};

// Dates are plain YYYY-MM-DD strings throughout.
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
export const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
export const fmt = (iso, o = { weekday: "short", month: "short", day: "numeric" }) => new Date(iso.slice(0, 10)).toLocaleDateString(undefined, { ...o, timeZone: "UTC" });
export const fmtTime = (ts) => new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const sessionDate = (program, m) => addDays(program.starts_on, (m.week - 1) * 7 + m.day - 1);
export const KINDS = [["lift", "Lift"], ["field", "Field"], ["primer", "Primer"], ["game", "Game"], ["off", "Off"]];
export const kindName = (k) => KINDS.find(([v]) => v === k)?.[1] ?? k;
export const labels = (rows) => { const n = {}; return rows.map((r) => `${r.block}${(n[r.block] = (n[r.block] ?? 0) + 1)}`); };
export const dose = (r) => [r.sets && `${r.sets} × ${r.reps || "?"}`, !r.sets && r.reps, r.load, r.tempo && `Tempo ${r.tempo}`, r.rest_seconds && `Rest ${r.rest_seconds}s`].filter(Boolean).join(", ");
export const bars = (points, unit) => {
  const max = Math.max(...points.map((p) => p.value), 1);
  return h("div", { class: "bars", role: "img", "aria-label": points.map((p) => `${p.label}: ${p.value} ${unit}`).join(", ") },
    points.map((p) => h("div", {}, h("b", {}, String(p.value)), h("i", { style: `height:${Math.max(6, (p.value / max) * 100)}px` }), h("small", {}, p.label))));
};
export const empty = (text) => h("p", { class: "empty" }, text);
export function tabs(items, current, go) {
  return h("div", { class: "tabs" }, items.map(([id, name]) => h("button", { type: "button", "aria-pressed": String(id === current), onclick: () => go(id) }, name)));
}
