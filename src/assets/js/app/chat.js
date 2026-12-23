// The message thread between Charlie and one athlete. Both sides and parents (read-only) use this same piece.
import { sb, ok, h, toast } from "./lib.js?v=1";

const COLS = "id, author_id, body, created_at, read_at, is_auto", EVERY = 5000;
const mark = () => { const t = document.createElement("template"); t.innerHTML = '<svg class="chat-mark" viewBox="0 0 48 48" aria-hidden="true"><rect x="3" y="8" width="3.5" height="32" rx="1.75" fill="#5cc8ff"/><rect x="41.5" y="8" width="3.5" height="32" rx="1.75" fill="#5cc8ff"/><text x="24" y="31.5" text-anchor="middle" font-family="Oswald, sans-serif" font-weight="600" font-size="19" letter-spacing="0.4" fill="currentColor">BTL</text></svg>'; return t.content.firstChild; };
const drafts = new Map(); // half-written messages survive switching screens
const day = (d) => d.toDateString();
const stamp = (ts) => {
  const d = new Date(ts), now = new Date(), time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (day(d) === day(now)) return `Today ${time}`;
  if (day(d) === day(new Date(now - 864e5))) return `Yesterday ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}, ${time}`;
};

// side: "athlete", "coach" or "parent". Messages from the reader's side sit on the right; a parent sees it the way their athlete does.
// start: [title, text] for a chat with no messages yet.
export function chat({ athleteId, side, hint, start, onRead }) {
  const list = h("div", { class: "chat-list", role: "log", "aria-label": "Messages", tabindex: "0" }, h("p", { class: "chat-empty" }, "Loading messages"));
  const box = h("div", { class: "chat" }, list), seen = new Map(), held = new Set(); // held: automatic replies waiting behind the typing bubble
  const fromAthlete = (m) => m.author_id === athleteId, mine = (m) => (side === "coach" ? !fromAthlete(m) : fromAthlete(m));
  let drawn = null, known = null, inView = false, marking = false, stick = true;
  // Stay on the newest message unless the reader has scrolled up, even when the keyboard changes the height.
  list.addEventListener("scroll", () => { stick = list.scrollHeight - list.scrollTop - list.clientHeight < 80; });
  new ResizeObserver(() => { if (stick) list.scrollTop = list.scrollHeight; }).observe(list);

  const draw = (toEnd) => {
    // Once a coach has answered, the automatic replies before it have done their job, so they're left out.
    // The ones with 911 or 988 in them stay: that help should always be there.
    const answered = [...seen.values()].reduce((a, m) => (!m.is_auto && !fromAthlete(m) && m.created_at > a ? m.created_at : a), "");
    const spent = (m) => m.is_auto && m.created_at < answered && !/\b(911|988)\b/.test(m.body);
    for (const id of held) if (spent(seen.get(id))) held.delete(id);
    const all = [...seen.values()].filter((m) => !held.has(m.id) && !spent(m)).sort((a, b) => (a.created_at < b.created_at ? -1 : 1)), now = all.map((m) => m.id).join() + (held.size ? "+" : "");
    if (now === drawn) return;
    const atEnd = toEnd || stick;
    drawn = now;
    list.replaceChildren(...(all.length ? all.flatMap((m, i) => {
      const prev = all[i - 1], gap = !prev || new Date(m.created_at) - new Date(prev.created_at) > 36e5, next = all[i + 1];
      const last = !next || mine(next) !== mine(m) || !!next.is_auto !== !!m.is_auto || new Date(next.created_at) - new Date(m.created_at) > 36e5;
      return [gap ? h("p", { class: "chat-time" }, stamp(m.created_at)) : null, h("p", { class: `bubble${mine(m) ? " mine" : ""}${m.is_auto ? " auto" : ""}${last ? " last" : ""}`, title: stamp(m.created_at) }, m.is_auto ? h("span", { class: "chat-auto" }, "Automatic reply") : h("span", { class: "sr-only" }, fromAthlete(m) ? "Athlete: " : "Coach: "), m.body)].filter(Boolean);
    }) : [h("div", { class: "chat-start" }, mark(), h("strong", {}, start[0]), h("p", {}, start[1]))]), ...(held.size ? [h("p", { class: "bubble auto last chat-typing" }, h("span", { class: "sr-only" }, "Reply coming"), h("i"), h("i"), h("i"))] : []));
    if (atEnd) list.scrollTop = list.scrollHeight;
  };
  // Opening the thread clears the "new" badge, but only for messages actually on screen.
  const read = async () => {
    if (side === "parent" || marking || !inView || document.hidden) return;
    const unread = [...seen.values()].filter((m) => !mine(m) && !m.read_at);
    if (!unread.length) return;
    marking = true;
    try {
      const upto = unread.reduce((a, m) => (m.created_at > a ? m.created_at : a), "");
      ok(await sb.rpc("mark_chat_read", { p_athlete: athleteId, p_upto: upto }));
      for (const m of unread) m.read_at = upto;
      onRead?.();
    } catch { /* stays marked as new; the next check tries again */ } finally { marking = false; }
  };
  const load = async () => {
    let q = sb.from("coach_feedback").select(COLS).eq("athlete_id", athleteId);
    // After the first load, only ask for recent messages, with a minute of overlap so none slip through.
    const newest = [...seen.values()].reduce((a, m) => Math.max(a, Date.parse(m.created_at)), 0);
    if (newest) q = q.gte("created_at", new Date(newest - 6e4).toISOString());
    const before = known; let fresh = 0; // two checks can overlap, so compare with the count when this one started
    for (const m of ok(await q.order("created_at", { ascending: false }).limit(300))) if (!seen.get(m.id)?.read_at) {
      // A fresh automatic reply shows three dots for a moment first, so it doesn't jump in.
      if (side === "athlete" && newest && m.is_auto && !seen.has(m.id)) { held.add(m.id); setTimeout(() => { held.delete(m.id); draw(); }, 1600); }
      if (!seen.has(m.id)) fresh++;
      seen.set(m.id, m);
    }
    draw(); await read();
    // Fewer messages than there should be means the coach deleted the chat, so start over.
    const { count, error } = await sb.from("coach_feedback").select("id", { count: "exact", head: true }).eq("athlete_id", athleteId);
    if (error || count == null) return;
    if (before !== null && count < before + fresh) { known = null; return reload(); }
    known = count;
  };
  const reload = () => { seen.clear(); return load(); };
  load().catch((e) => { if (!seen.size) list.replaceChildren(h("p", { class: "chat-empty" }, `Messages didn't load. ${e.message}`)); });
  new IntersectionObserver(([e]) => { inView = e.isIntersecting; read(); }).observe(list);
  let joined = false;
  const timer = setInterval(() => {
    if (box.isConnected) joined = true; else { if (joined) clearInterval(timer); return; }
    if (!document.hidden) load().catch(() => {});
  }, EVERY);

  if (side !== "parent") {
    const text = h("textarea", { rows: 1, maxlength: 2000, "aria-label": "Message", placeholder: "Message", value: drafts.get(athleteId) ?? "" });
    const send = h("button", { type: "submit", class: "chat-send", "aria-label": "Send" });
    send.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5.5 11.5L12 5l6.5 6.5"/></svg>';
    const fit = () => { text.style.height = "auto"; text.style.height = `${Math.min(text.scrollHeight + 2, 140)}px`; send.disabled = !text.value.trim(); drafts.set(athleteId, text.value); };
    let sending = false;
    const form = h("form", { class: "chat-box", onsubmit: async (e) => {
      e.preventDefault();
      const body = text.value.trim();
      if (!body || sending) return;
      sending = true; send.disabled = true;
      try {
        const m = ok(await sb.from("coach_feedback").insert({ athlete_id: athleteId, body }).select(COLS).single());
        seen.set(m.id, m); if (text.value.trim() === body) text.value = "";
        draw(true);
        load().catch(() => {}); // an automatic reply may already be there
      } catch { toast("Message didn't send. It's still in the box, so try again.", true); } finally { sending = false; fit(); text.focus(); }
    } }, text, send);
    text.addEventListener("input", fit);
    // Enter sends from a real keyboard; on a phone it adds a line, like texting.
    text.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) { e.preventDefault(); form.requestSubmit(); } });
    box.append(form);
    requestAnimationFrame(fit);
  }
  if (hint) box.append(h("p", { class: "chat-hint" }, hint));
  box.reload = reload;
  return box;
}
