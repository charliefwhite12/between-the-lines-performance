// Where a club adds its games, tournaments and showcases. The link holds a private code for one team; there's no account and no athlete is ever shown.
import { sb, ok, toast } from "./app/lib.js?v=4";
import { ask } from "./app/ask.js?v=1";
import { eventForm, eventRow } from "./app/dates-report.js?v=1";

const $ = (id) => document.getElementById(id), token = location.hash.slice(1);
const form = eventForm({ save: async (v) => {
  ok(await sb.rpc("club_add_date", { p_token: token, p_kind: v.kind, p_title: v.title, p_starts_on: v.starts_on, p_ends_on: v.ends_on }));
  toast("Added. Charlie will plan training around it.");
  form.querySelector("input").value = "";
  await load();
} });

async function load() {
  const { team, dates } = ok(await sb.rpc("club_dates", { p_token: token }));
  $("club-title").textContent = `${team} dates`;
  $("club-intro").textContent = "Add every game, tournament and showcase you know about. Charlie plans training around them so your athletes show up fresh.";
  $("club-list").replaceChildren(...dates.map((e) => eventRow(e, { remove: e.mine ? async () => {
    if (!await ask(`Remove ${e.title}?`, "It comes off every athlete's calendar on this team.", [[true, "Remove", true]])) return;
    ok(await sb.rpc("club_remove_date", { p_token: token, p_id: e.id })); toast("Removed."); await load();
  } : null })));
  $("club-none").hidden = dates.length > 0;
  $("club-body").hidden = false;
}

try {
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error("This link isn't complete. Open the full link Charlie sent you.");
  $("club-form").append(form);
  await load();
} catch (e) { $("club-intro").textContent = e.message; }
