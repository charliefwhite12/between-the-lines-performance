// Charlie's screens: athletes, programs, exercise library, program builder.
import { sb, ok, account, forms, h, field, options, toast, act, today, addDays, fmt, fmtTime, sessionDate, KINDS, kindName, labels, dose, empty, tabs } from "./lib.js?v=4";
import { chat } from "./chat.js?v=8";
import { planner, plansAround, saveChanges } from "./planner.js?v=9";
import { ask } from "./ask.js?v=1";
import { eventForm, eventRow, upcoming } from "./dates-report.js?v=1";
import { loadTemplates as loadPrograms, strip, yearBuilder } from "./year-builder.js?v=1";
import { tracksOf } from "./year.js?v=1";
import { birthday, dateField } from "./dates.js?v=4";
import { athleteStatus, byTeam, weekCount } from "./status.js?v=7";
import { loadForms, formRequired, formLine, formsCard, signedFor } from "./forms.js?v=3";
import { paperwork } from "./paperwork.js?v=1";
import { KEY_LIFTS, WEEKS, allRows, liftName, liftProgress, swapOf } from "./progress.js?v=4";

const CATEGORIES = ["strength", "power", "speed", "agility", "conditioning", "mobility", "core", "recovery", "skill"];
const uses = (...words) => (e) => e.equipment.some((g) => words.some((w) => g.toLowerCase().includes(w)));
const loaded = uses("barbell", "dumbbell", "kettlebell", "ball", "rack");
// Types are worked out from the name, category and equipment, so a new "Something Hold" shows up under Isometrics by itself.
const MOVES = ["speed", "power", "conditioning", "agility"];
const TYPES = {
  Barbell: uses("barbell", "trap bar", "ez bar"), Dumbbell: uses("dumbbell"), Kettlebell: uses("kettlebell"),
  "Medicine ball": uses("medicine ball", "slam ball"), Plyometrics: (e) => e.category === "power" && (!loaded(e) || /jump/i.test(e.name)),
  "Running drills": (e) => MOVES.includes(e.category) && /^a-run|skip|march|knees|kicks|straight-leg|ankling|fast leg|dribble run|wicket|^jog$|wall (drive|sprint)|sprinter pull/i.test(e.name),
  Sprints: (e) => MOVES.includes(e.category) && /sprint|strides|tempo|build-up|\bdash\b|wicket/i.test(e.name) && !/hold|pull$/i.test(e.name),
  Footwork: (e) => e.category === "agility" || /ladder|hurdle run|jump rope/i.test(e.name), Shuttles: (e) => /shuttle|3-cone|505|illinois|t drill|beep test|yo-yo|30-15/i.test(e.name), Conditioning: (e) => e.category === "conditioning",
  Isometrics: (e) => e.category !== "agility" && /\b(hold|isometric|plank|wall sit|toe-off)\b/i.test(e.name) && !/rotation|walk-up|\brow\b/i.test(e.name),
  "Band or cable": uses("band", "cable"), "No equipment": (e) => !e.equipment.length,
};
const DAYS = [1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), `Day ${d}`]);

export async function coachApp(root, me) {
  let tab = "athletes";
  let dirty = new Set();
  window.addEventListener("beforeunload", (e) => { if (dirty.size) e.preventDefault(); });

  // Messages from athletes nobody has opened yet. The red count sits on the Messages tab on every screen.
  const dot = h("i", { class: "count", hidden: true });
  const badge = (n) => h("i", { class: "count", "aria-label": `${n} new message${n === 1 ? "" : "s"}` }, n > 99 ? "99+" : String(n));
  const loadNew = async () => {
    const rows = ok(await sb.from("coach_feedback").select("athlete_id, author_id").is("read_at", null).order("created_at", { ascending: false }).limit(1000)), m = new Map();
    for (const r of rows) if (r.author_id === r.athlete_id) m.set(r.athlete_id, (m.get(r.athlete_id) ?? 0) + 1);
    return m;
  };
  const countNew = async () => {
    const m = await loadNew(), n = [...m.values()].reduce((a, b) => a + b, 0);
    dot.hidden = !n; dot.textContent = n > 99 ? "99+" : n || ""; dot.setAttribute("aria-label", `${n} new message${n === 1 ? "" : "s"}`);
    return m;
  };
  setInterval(() => { if (!document.hidden && dot.isConnected) countNew().catch(() => {}); }, 10000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && dot.isConnected) countNew().catch(() => {}); });

  // Every screen change goes through here, so unsaved work always gets a warning.
  const open = async (screen, t = tab) => {
    if (dirty.size && !confirm("You have unsaved changes. Leave without saving?")) return;
    dirty = new Set();
    tab = t;
    const body = h("div", { class: "co-body" }, empty("Loading"));
    root.replaceChildren(tabs([["athletes", "Athletes"], ["messages", ["Messages", dot]], ["programs", "Programs"], ["exercises", "Exercises"]], tab, (x) => open({ athletes, messages, programs, exercises }[x], x)), body);
    countNew().catch(() => {});
    window.scrollTo(0, 0);
    try { body.replaceChildren(...[await screen()].flat(Infinity).filter(Boolean)); }
    catch (e) { console.error(e); body.replaceChildren(empty(e.message)); }
  };
  const back = (text, screen) => h("button", { type: "button", class: "back", onclick: () => open(screen) }, text);
  const small = (text, fn, extra = {}) => h("button", { type: "button", class: "btn secondary small", onclick: act(fn), ...extra }, text);

  // ---------- Athletes ----------
  // Asks first. who: { user_id } for an account, { invite_id } for someone still waiting.
  const deleteAthlete = async (who, name, text) => {
    if (!await ask(`Delete ${name}?`, text, [[true, "Delete", true]])) return false;
    await account("remove", who); toast(`${name} deleted.`); return true;
  };
  // Links are emailed by the server, which says whether each one went out. The link stays here as a backup.
  const linkBox = ({ links }) => h("div", { class: "card" }, h("h3", {}, links.every((l) => l.sent) ? (links[0].who === "reset" ? "Password reset email sent" : links.length > 1 ? "Activation emails sent" : "Activation email sent") : links.length > 1 ? "Send these links" : "Send this link"),
    links.length > 1 ? h("p", { class: "note" }, "The parent goes first. The athlete's link works once the parent has approved.") : null,
    links.map((l) => { const i = h("input", { readonly: true, value: l.url, onfocus: (e) => e.target.select() });
      return h("div", {}, h("div", { class: "copy" }, field(`${l.name} (${l.who === "reset" ? "new password" : l.who})`, i), small("Copy", async () => { await navigator.clipboard.writeText(l.url); toast("Link copied."); })),
        h("p", { class: `state sent-note ${l.sent ? "good" : "warn"}` }, l.sent ? `Emailed to ${l.email}` : `The email to ${l.email} didn't go out. Copy the link and send it yourself.`)); }),
    h("p", { class: "meta" }, "Each link works once. This is the only time it's shown, but you can always make a new one."));

  const NONE = "none", NEW = "new"; // Not team names: real ones are prefixed with "t:" in the lists below.
  let team = ""; // The team being shown: "", "none" or "t:Name". Kept so the list looks the same after opening an athlete.
  const key = (t) => (t ? `t:${t}` : NONE);
  const teamNames = (...rows) => [...new Set(rows.flat().map((x) => x.team).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const loadTeams = async () => teamNames(...await Promise.all([sb.from("profiles").select("team").not("team", "is", null).then(ok), sb.from("invites").select("team").is("used_at", null).not("team", "is", null).then(ok)]));
  const setTeam = async (id, name) => ok(await sb.rpc("set_team", { p_id: id, p_team: name }));
  function teamPicker(names, value) {
    const add = h("input", { maxlength: 60, placeholder: "Calvert Hall" }), box = field("New team name", add);
    const pick = h("select", {}, options([[NONE, "No team"], ...names.map((t) => [key(t), t]), [NEW, "Add a new team…"]], value || NONE));
    const sync = () => { box.hidden = !(add.required = pick.value === NEW); };
    pick.addEventListener("change", () => { sync(); if (pick.value === NEW) add.focus(); });
    sync();
    return { fields: [field("Team", pick), box], set: (v) => { pick.value = v || NONE; sync(); }, value: () => (pick.value === NEW ? add.value.trim() : pick.value === NONE ? "" : pick.value.slice(2)) };
  }
  // A program to start with, for someone who hasn't set up yet. The first day only shows once a program is picked; it begins on the next Monday.
  const loadTemplates = () => sb.from("programs").select("id, title").is("athlete_id", null).order("title").then(ok);
  const setProgram = async (invite, { id, start }) => ok(await sb.rpc("set_invite_program", { p_invite: invite, p_template: id || null, p_starts_on: id ? start : null }));
  function programPicker(templates, value, starts) {
    let day = null;
    const slot = h("div", { class: "pick-day" }), pick = h("select", {}, options([["", "No program yet"], ...templates.map((t) => [t.id, t.title])], value ?? ""));
    const sync = () => { day = pick.value ? dateField("First day", day?.value() || starts || addDays(today(), (8 - new Date(today()).getUTCDay()) % 7)) : null; slot.replaceChildren(...(day ? [day.el] : [])); };
    pick.addEventListener("change", sync); sync();
    return { fields: [field("Program", pick), slot], value: () => ({ id: pick.value, start: day?.value() ?? "" }) };
  }
  const isMinor = (dob) => { const d = new Date(); d.setFullYear(d.getFullYear() - 18); return !!dob && dob > d.toISOString().slice(0, 10); };
  // Name, email and birthday for an athlete or parent. `who` is { user_id } or, before they've set up, { invite_id }.
  function person(p, who, kid = true) {
    const name = h("input", { required: true, maxlength: 120, value: p.full_name ?? "" }), email = h("input", { type: "email", required: true, maxlength: 254, value: p.email ?? "" }), dob = kid ? birthday("Birthday", p.date_of_birth) : null;
    return { fields: [field("Name", name), field("Email", email), dob?.el],
      // False means they backed out of changing the email, so nothing should be saved.
      save: async () => {
        const e = email.value.trim().toLowerCase(), moved = e !== (p.email ?? "");
        if (!moved && name.value.trim() === (p.full_name ?? "") && (!dob || dob.value() === p.date_of_birth)) return true;
        if (moved && who.user_id && !confirm(`Change the sign-in email to ${e}? ${p.full_name || "They"} will use it to sign in from now on. The password stays the same.`)) return false;
        await account("update", { ...who, full_name: name.value, email: e, ...(dob && { date_of_birth: dob.value() }) });
        return true;
      } };
  }
  const addParent = (who, done, mark) => { const n = h("input", { required: true, maxlength: 120 }), e = h("input", { type: "email", required: true, maxlength: 254 });
    return h("details", { class: "card" }, h("summary", {}, "Add a parent"), h("form", { class: "fold", oninput: mark, onsubmit: act(async () => { const r = await account("add_parent", { ...who, full_name: n.value, email: e.value }); n.value = e.value = ""; await done(r); }) }, h("div", { class: "grid2" }, field("Parent or guardian name", n), field("Parent or guardian email", e)), h("button", { class: "btn", type: "submit" }, "Create parent link"))); };

  const initials = (p) => (p.full_name || p.email || "?").trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const face = (p) => h("span", { class: "face", "aria-hidden": "true" }, initials(p));
  // Everything the status line needs, for one athlete or all of them.
  async function training(id) {
    const only = (q, col) => (id ? q.eq(col, id) : q);
    const [programs, finished, logs, sent] = await Promise.all([
      only(sb.from("programs").select("id, athlete_id, starts_on, is_published, program_modules(id, week, day, kind)"), "athlete_id").not("athlete_id", "is", null).then(ok),
      only(sb.from("module_progress").select("user_id, module_id, completed_at"), "user_id").not("completed_at", "is", null).order("completed_at", { ascending: false }).limit(1000).then(ok),
      only(sb.from("workout_logs").select("user_id, performed_on"), "user_id").order("performed_on", { ascending: false }).limit(1000).then(ok),
      only(sb.from("coach_feedback").select("athlete_id, author_id, created_at"), "athlete_id").eq("is_auto", false).order("created_at", { ascending: false }).limit(1000).then(ok),
    ]);
    const local = (ts) => { const d = new Date(ts); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
    const done = new Set(finished.map((x) => x.module_id));
    return (who) => ({ now: today(), done,
      sessions: programs.filter((p) => p.athlete_id === who).flatMap((p) => p.program_modules.map((m) => ({ id: m.id, kind: m.kind, date: sessionDate(p, m), published: p.is_published }))),
      days: [...finished.filter((x) => x.user_id === who && !Number.isNaN(Date.parse(x.completed_at))).map((x) => local(x.completed_at)), ...logs.filter((l) => l.user_id === who).map((l) => l.performed_on), ...sent.filter((m) => m.athlete_id === who && m.author_id === who).map((m) => local(m.created_at))] });
  }

  const sentNote = (r) => toast(r.sent ? `Paperwork emailed to ${r.email}. They get a link to create a password once it's signed.` : `The email to ${r.email} didn't go out. Try again in a few minutes.`, !r.sent);
  let seek = "", show = "all"; // Kept, like the team, so the list looks the same after opening an athlete.
  async function athletes(made) {
    const [people, invites, about, unread, templates, papers, required, around] = await Promise.all([
      sb.from("profiles").select("id, full_name, email, sport, position, team, is_suspended, created_at").eq("role", "client").not("date_of_birth", "is", null).order("full_name").then(ok),
      sb.from("invites").select("id, full_name, email, expires_at, athlete_invite_id, team, date_of_birth, program_id, program_starts_on").eq("purpose", "invite").eq("role", "client").is("used_at", null).order("created_at", { ascending: false }).then(ok),
      training(), loadNew(), loadTemplates(), loadForms(), formRequired(), plansAround(),
    ]);
    const due = around.filter((p) => p.changes.length);
    const info = new Map(people.map((p) => { const s = athleteStatus({ ...about(p.id), paused: p.is_suspended, since: p.created_at?.slice(0, 10) }); return [p.id, { ...s, fresh: unread.get(p.id) ?? 0 }]; }));
    people.sort(byTeam);

    const name = h("input", { required: true, maxlength: 120 }), email = h("input", { type: "email", required: true });
    const gName = h("input", { maxlength: 120 }), gEmail = h("input", { type: "email" });
    const parent = h("div", { class: "grid2", hidden: true }, field("Parent or guardian name", gName), field("Parent or guardian email", gEmail));
    const dob = birthday("Birthday", "", (d) => { const minor = isMinor(d); parent.hidden = !minor; gName.required = gEmail.required = minor; });
    // A parent's invite follows their athlete's team.
    const kid = new Map(invites.map((i) => [i.id, i]));
    for (const i of invites) if (i.athlete_invite_id) i.team = kid.get(i.athlete_invite_id)?.team;
    const child = (i) => kid.get(i.athlete_invite_id) ?? i; // a parent sits right under their athlete
    invites.sort((a, b) => byTeam({ ...child(a), team: a.team }, { ...child(b), team: b.team }) || !!a.athlete_invite_id - !!b.athlete_invite_id);
    const names = teamNames(people, invites), inTeam = (x) => !team || key(x.team) === team;
    if (team && ![...people, ...invites].some(inTeam)) team = "";
    if (!people.length && invites.length) show = "waiting";

    const row = (p) => { const i = info.get(p.id); return h("button", { type: "button", class: "item person", onclick: () => open(() => athlete(p.id)) }, face(p),
      h("span", { class: "who" }, h("strong", {}, p.full_name || p.email), h("small", {}, [p.sport, p.position].filter(Boolean).join(", ") || p.email)),
      h("span", { class: `state ${i.tone}` }, i.text), i.fresh ? badge(i.fresh) : null); };
    const needsForm = (i) => required && !i.athlete_invite_id && !signedFor(papers, i);
    const waiting = (i) => h("div", { class: "item wraps" },
      h("span", { class: "grow" }, h("strong", {}, i.full_name), h("small", {}, [i.athlete_invite_id ? `Parent of ${kid.get(i.athlete_invite_id)?.full_name ?? "athlete"}` : "Athlete", i.email, new Date(i.expires_at) < new Date() && "expired"].filter(Boolean).join(", ")), i.program_id ? h("small", { class: "starts" }, `Starts with ${templates.find((t) => t.id === i.program_id)?.title ?? "a program"} on ${fmt(i.program_starts_on)}`) : null, formLine(papers, required, child(i)) ? h("small", { style: "display:block" }, formLine(papers, required, child(i))) : null),
      h("span", { class: "pair-btns" }, me.role === "admin" || !i.athlete_invite_id ? small("Edit", () => open(() => invitee(i, names, templates))) : null,
        // The paperwork comes first, and it's one form per athlete. A parent only gets their own login once it's signed.
        !needsForm(child(i)) ? small("Resend activation email", async () => { const r = await account("renew", { invite_id: i.id }); await open(() => athletes(r)); }, { "aria-label": `Resend activation email to ${i.full_name}` })
          : i.athlete_invite_id ? null : small("Send paperwork again", async () => { sentNote(await forms("invite_again", { invite_id: i.id })); await open(() => athletes()); }, { "aria-label": `Send the paperwork for ${i.full_name} again` }),
        me.role === "admin" ? small("Delete", async () => { if (await deleteAthlete({ invite_id: i.id }, i.full_name, i.athlete_invite_id ? "Their setup link stops working. This can't be undone." : "Their setup link stops working, and so does a parent's. This can't be undone.")) await open(() => athletes()); }, { class: "btn small danger", "aria-label": `Delete ${i.full_name}` }) : null));
    const roster = h("div", { class: "list" }), chips = h("div", { class: "chips", role: "group", "aria-label": "Show" });
    const draw = () => {
      const hit = (x) => inTeam(x) && [x.full_name, x.email, x.team, x.sport, x.position].some((v) => (v ?? "").toLowerCase().includes(seek.trim().toLowerCase()));
      const groups = { all: people.filter(hit), never: people.filter((p) => hit(p) && info.get(p.id).never), waiting: invites.filter(hit) };
      chips.replaceChildren(...[["all", "All"], ["never", "Not active yet"], ["waiting", "Waiting to set up"]].map(([id, text]) =>
        h("button", { type: "button", "aria-pressed": String(id === show), onclick: () => { show = id; draw(); chips.querySelector('[aria-pressed="true"]').focus(); } }, text, h("b", {}, String(groups[id].length)))));
      // Already in order, so a new heading starts wherever the team changes. No headings until there are teams.
      const list = groups[show], line = show === "waiting" ? waiting : row;
      const titled = (x, n) => [names.length && (!n || key(x.team) !== key(list[n - 1].team)) ? h("div", { class: "team-row" }, h("h3", { class: "team-top" }, x.team || "No team"), x.team ? small("Team dates and year", () => open(() => teamPage(x.team)), { "aria-label": `Dates and year plan for ${x.team}` }) : null) : null, line(x)].filter(Boolean);
      roster.replaceChildren(...(list.length ? list.flatMap(titled) : [empty(!people.length && !invites.length ? "No athletes yet. Add your first one to get started." : seek.trim() || team ? "Nobody matches that search or team." : show === "never" ? "Everyone has been active." : show === "waiting" ? "Nobody is waiting. Everyone has set up their account." : "Nobody here yet.")]));
    };
    const search = h("input", { type: "search", placeholder: "Search name, team or email", "aria-label": "Search athletes", value: seek, oninput: (e) => { seek = e.target.value; draw(); } });
    const pick = teamPicker(names, team), first = programPicker(templates);
    const filter = names.length ? h("select", { onchange: (e) => { team = e.target.value; draw(); pick.set(team); } }, options([["", "All teams"], ...names.map((t) => [key(t), t]), ...([...people, ...invites].some((x) => !x.team) ? [[NONE, "No team"]] : [])], team)) : null;
    const form = h("form", { class: "card", hidden: !!(people.length || invites.length), onsubmit: act(async () => {
      const r = await (required ? forms : account)("invite", { full_name: name.value, email: email.value, date_of_birth: dob.value(), guardian_name: gName.value, guardian_email: gEmail.value });
      const t = pick.value(), plan = first.value();
      // The links only show once, so a team or program that won't save must never hide them.
      if (t || plan.id) try {
        const i = ok(await sb.from("invites").select("id").eq("email", email.value.trim().toLowerCase()).eq("purpose", "invite").is("athlete_invite_id", null).is("used_at", null).order("created_at", { ascending: false }).limit(1).single());
        if (plan.id) await setProgram(i.id, plan);
        const saved = t && await setTeam(i.id, t);
        if (team) team = key(saved);
      } catch (e) { console.error(e); team = ""; toast("Athlete added, but the team or program didn't save. Tap Edit under Waiting to set up.", true); }
      else if (team) team = NONE;
      seek = "";
      if (required) { if (r.signed) toast("Added. Their paperwork is already signed, so tap Create account under Consent forms."); else sentNote(r); }
      await open(() => athletes(required ? null : r));
    }) }, h("h3", {}, "Add an athlete"), h("div", { class: "grid2" }, field("Athlete's name", name), field("Athlete's email", email), dob.el, pick.fields, first.fields), h("p", { class: "meta" }, "If you pick a program, it's on their calendar the first time they sign in."), parent, h("button", { class: "btn", type: "submit" }, required ? "Add and send paperwork" : "Add and send activation email"));
    const add = h("button", { type: "button", class: "btn small", "aria-expanded": String(!form.hidden), onclick: () => { form.hidden = !form.hidden; add.setAttribute("aria-expanded", String(!form.hidden)); add.textContent = form.hidden ? "Add athlete" : "Close form"; if (!form.hidden) name.focus(); } }, form.hidden ? "Add athlete" : "Close form");
    draw();
    return [h("div", { class: "screen-top" }, h("h2", {}, "Athletes"), add), made ? linkBox(made) : null, form,
      due.length ? h("section", { class: "card" }, h("h3", {}, "Games to plan around"), h("p", {}, "These athletes have a game, tournament or showcase coming up. Look over the suggested changes and approve them."),
        h("div", { class: "ar-list" }, due.slice(0, 6).map((p) => h("button", { type: "button", class: "ar-row", onclick: () => open(() => athlete(p.id)) }, h("span", { class: "ar-text" }, h("b", {}, p.full_name || p.email), h("small", {}, `${p.changes[0].event.title}, ${fmt(p.changes[0].event.starts_on)}`)), h("span", { class: "ar-do" }, `${p.changes.length} change${p.changes.length === 1 ? "" : "s"}`)))), due.length > 6 ? h("p", { class: "meta" }, `And ${due.length - 6} more.`) : null) : null,
      formsCard(papers, new Set(people.map((x) => x.email)), () => open(() => athletes())),
      people.length || invites.length ? h("div", { class: "finder" }, search, filter && field("Show team", filter)) : null, people.length || invites.length ? chips : null, roster];
  }

  // One team: its dates, the link its club uses to add them, and a year for everyone at once.
  async function teamPage(name) {
    const here = () => open(() => teamPage(name)), ids = ok(await sb.from("profiles").select("id").eq("team", name).eq("role", "client").not("date_of_birth", "is", null)).map((x) => x.id);
    const [people, dates, links, templates] = await Promise.all([ids.length ? plansAround(ids) : [], sb.from("competitions").select("*").eq("team", name).then(ok), sb.from("club_links").select("team, created_at, expires_at").eq("team", name).then(ok), loadPrograms()]);
    const list = upcoming(dates), due = people.filter((p) => p.changes.length), n = due.reduce((a, p) => a + p.changes.length, 0), link = links[0], out = h("div", {});
    const make = async () => {
      if (link && !await ask("Make a new link?", "The link you sent before stops working.", [[true, "Make new link"]])) return;
      const i = h("input", { readonly: true, value: `${location.origin}/club.html#${ok(await sb.rpc("make_club_link", { p_team: name }))}`, onfocus: (e) => e.target.select() });
      out.replaceChildren(h("div", { class: "copy" }, field("Link for the club", i), small("Copy", async () => { await navigator.clipboard.writeText(i.value); toast("Link copied."); })), h("p", { class: "meta" }, "Copy it now. It's only shown once, and it works for a year."));
    };
    return [back("Athletes", athletes), h("h2", {}, name), h("p", { class: "meta" }, people.length ? `${people.length} athlete${people.length === 1 ? "" : "s"}` : "Nobody on this team has set up yet."),
      n ? h("section", { class: "card" }, h("h3", {}, "Suggested changes around games"), h("p", {}, "Open an athlete to look at each change, or approve them all here."),
        h("div", { class: "ar-list" }, due.map((p) => h("button", { type: "button", class: "ar-row", onclick: () => open(() => athlete(p.id)) }, h("span", { class: "ar-text" }, h("b", {}, p.full_name || p.email)), h("span", { class: "ar-do" }, `${p.changes.length} change${p.changes.length === 1 ? "" : "s"}`)))),
        h("div", { class: "actions" }, h("button", { type: "button", class: "btn", onclick: act(async () => { let done = 0; for (const p of due) done += await saveChanges(p.id, p.changes); toast(`${done} changes made.`); await here(); }) }, `Approve all ${n}`))) : null,
      h("section", { class: "card" }, h("h3", {}, "Team games and events"), list.length ? h("div", { class: "ev-list" }, list.map((e) => eventRow(e, { from: e.source === "club" ? "added by the club" : null, remove: async () => {
        if (!await ask(`Delete ${e.title}?`, `It comes off the calendar for everyone on ${name}.`, [[true, "Delete", true]])) return;
        ok(await sb.from("competitions").delete().eq("id", e.id)); toast("Deleted."); await here();
      } }))) : empty("No team dates yet."),
        eventForm({ save: async (v) => { ok(await sb.from("competitions").insert({ ...v, team: name, source: "coach", created_by: me.id }).select("id").single()); toast(`Added for everyone on ${name}.`); await here(); } })),
      h("section", { class: "card" }, h("h3", {}, "Let the club add its own dates"), h("p", {}, "Send this link to the team's coach or director. They can add and remove dates without an account. They never see athletes or workouts."),
        link ? h("p", { class: "meta" }, `A link made ${fmt(link.created_at)} is on until ${fmt(link.expires_at, { month: "short", day: "numeric", year: "numeric" })}.`) : null, out,
        h("div", { class: "actions" }, small(link ? "Make a new link" : "Make the link", make), link ? small("Turn the link off", async () => { ok(await sb.from("club_links").delete().eq("team", name)); toast("Link turned off."); await here(); }) : null)),
      people.length ? h("section", { class: "card" }, h("h3", {}, "Build a year for the whole team"), yearBuilder({ templates, people: people.map((p) => ({ id: p.id, name: p.full_name || p.email })), who: name, onDone: here })) : null];
  }
  // The same builder from the Programs tab, once someone is picked.
  async function yearPage(track) {
    const [people, templates] = await Promise.all([sb.from("profiles").select("id, full_name, email, team").eq("role", "client").not("date_of_birth", "is", null).order("full_name").then(ok), loadPrograms()]), teams = teamNames(people), slot = h("div", {});
    const pick = h("select", { onchange: () => {
      const all = pick.value.startsWith("t:"), who = people.filter((p) => (all ? p.team === pick.value.slice(2) : p.id === pick.value)), name = all ? pick.value.slice(2) : (who[0]?.full_name || who[0]?.email || "").split(" ")[0];
      slot.replaceChildren(...(who.length ? [h("section", { class: "card" }, yearBuilder({ templates, first: track, who: name, people: who.map((p) => ({ id: p.id, name: p.full_name || p.email })), onDone: () => (all ? open(() => teamPage(name), "athletes") : open(() => athlete(who[0].id), "athletes")) }))] : []));
    } }, options([["", "Pick an athlete or team"], ...teams.map((t) => [key(t), `Everyone on ${t}`]), ...people.map((p) => [p.id, p.full_name || p.email])], ""));
    return [back("Programs", programs), h("h2", {}, "Build a full year"), people.length ? h("div", { class: "card" }, field("Who it's for", pick)) : empty("Add an athlete first."), slot];
  }

  // ---------- Messages ----------
  const when = (ts) => { const d = new Date(ts); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString(undefined, { month: "short", day: "numeric" }); };
  const parentsOf = (id) => sb.from("guardian_links").select("relationship, guardian:profiles!guardian_links_guardian_id_fkey(id, full_name, email)").eq("athlete_id", id).eq("status", "active").then(ok);
  const thread = (p, parents, onRead) => { const c = chat({ athleteId: p.id, side: "coach", onRead, start: ["Start the conversation", `Check in with ${(p.full_name || "your athlete").trim().split(/\s+/)[0]}, share feedback or plan the week.`], hint: parents.length ? `${parents.map((g) => g.guardian.full_name).join(" and ")} can read this chat.` : null }); c.classList.add("coach"); return c; };
  // Deletes the whole thread for everyone who can see it. Owner only; the database checks too.
  const deleteChat = (p, c, after) => me.role === "admin" ? small("Delete chat", async () => {
    if (!await ask(`Delete the chat with ${p.full_name || p.email}?`, "Every message is deleted for you, the athlete and any parent. This can't be undone.", [[true, "Delete chat", true]])) return;
    ok(await sb.from("coach_feedback").delete().eq("athlete_id", p.id).select("id")); toast("Chat deleted.");
    await c.reload(); await after?.();
  }, { class: "btn small danger" }) : null;
  async function messages() {
    const people = ok(await sb.from("profiles").select("id, full_name, email, team").eq("role", "client").not("date_of_birth", "is", null).order("full_name"));
    if (!people.length) return [h("h2", {}, "Messages"), empty("Chats show up here once an athlete has an account.")];
    const list = h("div", { class: "inbox-list" }), pane = h("div", { class: "inbox-pane" }, empty("Pick an athlete to open the chat.")), el = h("div", { class: "inbox" }, list, pane);
    let on = null, drawn = "";
    const load = async () => {
      const [unread, recent] = await Promise.all([countNew(), sb.from("coach_feedback").select("athlete_id, author_id, body, created_at").eq("is_auto", false).order("created_at", { ascending: false }).limit(1000).then(ok)]);
      const last = new Map(); for (const m of recent) if (!(last.get(m.athlete_id)?.created_at >= m.created_at)) last.set(m.athlete_id, m);
      const at = (p) => last.get(p.id)?.created_at ?? "", sorted = [...people].sort((a, b) => !!unread.get(b.id) - !!unread.get(a.id) || (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0));
      const now = JSON.stringify([on, sorted.map((p) => [p.id, unread.get(p.id), at(p)])]);
      if (now === drawn) return;
      drawn = now;
      const focus = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
      list.replaceChildren(...sorted.map((p) => { const m = last.get(p.id), n = unread.get(p.id);
        return h("button", { type: "button", class: `item person${n ? " fresh" : ""}`, "data-id": p.id, "aria-current": p.id === on ? "true" : null, onclick: act(() => pickChat(p)) }, face(p),
          h("span", { class: "who" }, h("strong", {}, p.full_name || p.email), h("small", {}, m ? `${m.author_id === p.id ? "" : m.author_id === me.id ? "You: " : "Coach: "}${m.body.replace(/\s+/g, " ")}` : "No messages yet")),
          h("span", { class: "state" }, m ? when(m.created_at) : ""), n ? badge(n) : null); }));
      if (focus) list.querySelector(`[data-id="${focus}"]`)?.focus();
    };
    const close = () => { const id = on; on = null; el.classList.remove("open"); pane.replaceChildren(empty("Pick an athlete to open the chat.")); load().then(() => list.querySelector(`[data-id="${id}"]`)?.focus()).catch(() => {}); };
    async function pickChat(p) {
      const parents = await parentsOf(p.id);
      on = p.id; el.classList.add("open");
      const c = thread(p, parents, () => load().catch(() => {}));
      pane.replaceChildren(h("div", { class: "inbox-top" }, h("button", { type: "button", class: "back", onclick: close }, "All messages"), h("strong", {}, p.full_name || p.email), small("Open athlete page", () => open(() => athlete(p.id), "athletes")), deleteChat(p, c, load)), c);
      await load();
      if (matchMedia("(pointer: fine)").matches) pane.querySelector("textarea")?.focus();
    }
    pane.addEventListener("submit", () => setTimeout(() => load().catch(() => {}), 1200)); // show the message just sent
    const timer = setInterval(() => { if (!el.isConnected) clearInterval(timer); else if (!document.hidden) load().catch(() => {}); }, 10000);
    await load();
    return [h("h2", {}, "Messages"), el];
  }

  // Someone who hasn't set up yet. A link already sent keeps working after an edit.
  async function invitee(i, names, templates) {
    const kid = !i.athlete_invite_id, about = me.role === "admin" ? person(i, { invite_id: i.id }, kid) : null, t = kid ? teamPicker(names, key(i.team)) : null, first = kid ? programPicker(templates, i.program_id, i.program_starts_on) : null;
    const parents = kid ? ok(await sb.from("invites").select("id").eq("athlete_invite_id", i.id)) : [], alone = kid && isMinor(i.date_of_birth) && !parents.length;
    return [back("Athletes", athletes), h("h2", {}, i.full_name), h("p", { class: "meta" }, "Waiting to set up. The link you already sent still works after you save."),
      h("form", { class: "card", onsubmit: act(async () => {
        if (about) await about.save();
        if (t && t.value() !== (i.team ?? "")) await setTeam(i.id, t.value());
        if (first) { const f = first.value(); if (f.id !== (i.program_id ?? "") || (f.id && f.start !== i.program_starts_on)) await setProgram(i.id, f); }
        toast("Saved."); await open(athletes);
      }) }, h("div", { class: "grid2" }, about?.fields, t?.fields, first?.fields), h("button", { class: "btn", type: "submit" }, "Save details")),
      alone ? h("p", { class: "note" }, "Under 18, so a parent has to approve before this athlete can set up. Add one here.") : null,
      kid ? addParent({ invite_id: i.id }, (r) => open(() => athletes(r))) : null];
  }

  // Sits at the top of Recent training: is this athlete getting stronger on the lifts that matter most?
  const progressCard = (g, none) => g ? h("section", { class: "card" },
    h("h3", {}, "Main lift progress "), h("p", { class: "dose" }, h("strong", { style: "font-size:inherit", class: g.verdict === "positive" ? "done" : g.verdict === "negative" ? "draft" : "" }, { positive: "Positive", negative: "Trending down", mixed: "Mixed or steady" }[g.verdict]), `: ${g.up} of ${g.lifts.length} main ${g.lifts.length === 1 ? "lift is" : "lifts are"} up`),
    h("div", { class: "list" }, g.lifts.map((l) => h("div", { class: "item" }, h("span", { class: "grow" }, h("strong", {}, l.name), h("small", {}, `Estimated max ${l.from === l.to ? l.to : `${l.from} to ${l.to}`} lb, ${l.days} days logged`)), h("span", { class: l.trend === "up" ? "done" : l.trend === "down" ? "draft" : "meta" }, l.trend === "steady" ? "Steady" : `${l.trend === "up" ? "Up" : "Down"} ${Math.abs(l.change)}%`)))),
    h("p", { class: "meta" }, `Compares the first day logged in the last ${WEEKS} weeks with the best of the last two. The max is estimated from weight, reps and effort.`))
    : h("section", { class: "card" }, empty("Main lift progress shows up here once a big lift, like squat or bench, is logged with weight and reps on two different days."), none ? empty("Nothing logged yet.") : null);

  async function athlete(id, view = "calendar") {
    const here = (v = "calendar") => athlete(id, v);
    const [p, templates, logs, lifts, parents, done, names, unread, papers] = await Promise.all([
      sb.from("profiles").select("*").eq("id", id).single().then(ok),
      sb.from("programs").select("id, title").is("athlete_id", null).order("title").then(ok),
      sb.from("workout_logs").select("*, module_exercises(module_id)").eq("user_id", id).order("performed_on", { ascending: false }).order("created_at").limit(1000).then(ok),
      allRows((from, to) => sb.from("workout_logs").select("exercise_name, performed_on, load_lbs, reps, rpe, prescribed, notes").eq("user_id", id).gt("load_lbs", 0).gte("performed_on", addDays(today(), -7 * WEEKS)).order("performed_on", { ascending: false }).order("id").range(from, to).then(ok)),
      parentsOf(id),
      sb.from("module_progress").select("module_id, completed_at, data, program_modules(title)").eq("user_id", id).not("completed_at", "is", null).order("completed_at", { ascending: false }).limit(20).then(ok),
      loadTeams(), loadNew(),
      paperwork(id, [h("p", { class: "note" }, "No signed forms yet."), small("Send paperwork", async () => sentNote(await forms("invite_again", { user_id: id })))]),
    ]);
    const gains = liftProgress(lifts), state = h("span", { class: "state" }), facts = h("div", { class: "facts" });
    const fact = (label, value) => h("div", {}, h("small", {}, label), h("strong", {}, value));
    const summary = async () => {
      const about = (await training(id))(id), s = athleteStatus({ ...about, paused: p.is_suspended, since: p.created_at?.slice(0, 10) }), w = weekCount(about);
      state.className = `state ${s.tone}`; state.textContent = s.text;
      facts.replaceChildren(fact("This week", w.all ? `${w.done} of ${w.all} finished` : "Nothing planned"), fact("Main lifts", gains ? `${gains.up} of ${gains.lifts.length} going up` : "Not enough logged yet"));
    };

    // Calendar
    const plan = await planner({ athlete: p, templates, edit: (program, week) => open(() => builder(program, here, week)), onChange: () => summary().catch(() => {}), me: me.id });
    const calendar = () => [facts, plan];

    // Training
    const local = (ts) => { const d = new Date(ts); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
    const work = new Map(); // one entry per workout: its sets and the note the athlete left
    const workout = (k, title, date) => { if (!work.has(k)) work.set(k, { title: title || "Workout", date, sets: [], note: "" }); return work.get(k); };
    for (const l of logs) workout(l.module_exercises?.module_id ?? `${l.performed_on}|${l.session_title ?? ""}`, l.session_title, l.performed_on).sets.push(l);
    for (const x of done) workout(x.module_id, x.program_modules?.title, local(x.completed_at)).note = x.data?.note ?? "";
    const recent = [...work.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 12);
    const setText = (s) => { const lb = s.load_lbs != null && Number(s.load_lbs), hard = s.rpe != null ? `, RPE ${Number(s.rpe)}` : "";
      return lb ? [h("b", {}, `${lb} lb`), s.reps != null ? ` × ${s.reps}` : "", hard] : s.reps != null ? [h("b", {}, String(s.reps)), s.reps === 1 ? " rep" : " reps", hard] : ["Done", hard]; };
    const workoutCard = (w, i) => {
      const byName = new Map(); for (const l of w.sets) { const n = liftName(l) ?? "Exercise"; byName.set(n, [...(byName.get(n) ?? []), l]); }
      const lb = Math.round(w.sets.reduce((t, l) => t + Number(l.load_lbs ?? 0) * Number(l.reps ?? 0), 0)), n = byName.size;
      const facts = [n ? `${n} exercise${n === 1 ? "" : "s"}` : "Finished", lb ? `${lb.toLocaleString()} lb lifted` : null].filter(Boolean).join(", ");
      return h("details", { class: "card wk", open: i === 0 }, h("summary", {}, h("span", {}, h("small", {}, fmt(w.date)), h("strong", {}, w.title), h("small", {}, facts)), w.note ? h("i", { class: "wk-tag" }, "Note") : null),
        w.note ? h("blockquote", { class: "wk-note" }, h("small", {}, `${(p.full_name || "Athlete").trim().split(/\s+/)[0]}'s note`), w.note) : null,
        n ? h("ul", { class: "wk-list" }, [...byName].map(([name, sets]) => h("li", {}, h("strong", {}, name), swapOf(sets[0]) ? h("small", {}, `Swapped from ${sets[0].exercise_name}`) : null, sets[0].prescribed ? h("small", {}, `Plan: ${sets[0].prescribed.replace(/^(\d+) x /, "$1 × ").replace(/ ?@ /, ", ")}`) : null,
          h("ol", {}, [...sets].sort((a, b) => a.set_number - b.set_number).map((s) => h("li", {}, setText(s))))))) : h("p", { class: "meta" }, "No sets to log, or none were logged."));
    };
    const trainingTab = () => [progressCard(gains, !recent.length), recent.length ? [h("h3", {}, "Logged workouts"), recent.map(workoutCard)] : null];

    // Account: everything about the athlete saves together. Only an admin can change more than the team.
    const admin = me.role === "admin", about = admin ? person(p, { user_id: id }) : null, out = h("div", {}), t = teamPicker(names, key(p.team));
    const inp = (k, a = {}) => h("input", { value: p[k] ?? "", ...a });
    const d = { sport: inp("sport", { maxlength: 60 }), position: inp("position", { maxlength: 60 }), school: inp("school", { maxlength: 120 }), grad_year: inp("grad_year", { type: "number", min: 1950, max: 2100 }), phone: inp("phone", { maxlength: 32, type: "tel" }) };
    const made = h("div", {});
    const accountTab = () => [
      h("form", { class: "card", oninput: () => dirty.add("account"), onsubmit: act(async () => {
        if (about && !(await about.save())) return; // first, since a taken email is the likeliest thing to be turned down
        if (t.value() !== (p.team ?? "")) await setTeam(id, t.value());
        if (admin) ok(await sb.from("profiles").update(Object.fromEntries(Object.entries(d).map(([k, i]) => [k, i.value.trim() === "" ? null : k === "grad_year" ? Number(i.value) : i.value.trim()]))).eq("id", id).select().single());
        dirty.delete("account"); toast("Saved."); await open(() => here("account"));
      }) }, h("h3", {}, "Details"), h("div", { class: "grid3" }, about?.fields, t.fields, admin ? [field("Sport", d.sport), field("Position", d.position), field("School or club", d.school), field("Grad year", d.grad_year), field("Phone", d.phone)] : null), h("button", { class: "btn", type: "submit" }, "Save details")),
      admin ? null : h("section", { class: "card" }, h("h3", {}, "Contact"), h("dl", { class: "pairs" }, [["Email", p.email], ["Born", fmt(p.date_of_birth, { month: "long", day: "numeric", year: "numeric" })], ...parents.map((g) => ["Parent", `${g.guardian.full_name}, ${g.guardian.email}`])].map(([a, b]) => h("div", {}, h("dt", {}, a), h("dd", {}, b))))),
      admin ? parents.map(({ guardian: g }) => { const f = person(g, { user_id: g.id }, false), mark = `parent ${g.id}`;
        return h("form", { class: "card", oninput: () => dirty.add(mark), onsubmit: act(async () => { if (!(await f.save())) return; dirty.delete(mark); toast("Saved."); await open(() => here("account")); }) }, h("h3", {}, "Parent"), h("div", { class: "grid2" }, f.fields), h("button", { class: "btn", type: "submit" }, "Save parent")); }) : null,
      isMinor(p.date_of_birth) && !parents.length ? h("p", { class: "note" }, "Under 18 with no parent on the account yet. Add one here.") : null,
      made, addParent({ user_id: id }, (r) => { dirty.delete("new parent"); made.replaceChildren(linkBox(r)); }, () => dirty.add("new parent")),
      papers,
      h("section", { class: "card" }, h("h3", {}, "Sign-in"), out, h("div", { class: "actions" },
        small("Email password reset", async () => out.replaceChildren(linkBox(await account("reset", { user_id: id })))),
        parents.map((g) => small(`Email password reset to ${g.guardian.full_name}`, async () => out.replaceChildren(linkBox(await account("reset", { user_id: g.guardian.id }))))),
        admin ? small(p.is_suspended ? "Turn account back on" : "Pause account", async () => { if (!p.is_suspended && !confirm(`Pause ${p.full_name}'s account? They won't see programs until you turn it back on.`)) return; ok(await sb.from("profiles").update({ is_suspended: !p.is_suspended }).eq("id", id).select().single()); await open(() => here("account")); }) : null,
        admin ? small("Delete athlete", async () => {
          if (!await deleteAthlete({ user_id: id }, p.full_name || p.email, `This deletes their account, programs, logged workouts and chat. It can't be undone.${parents.length ? " A parent's sign-in goes too, unless they have another athlete here." : ""} To keep their history, pause the account instead.`)) return;
          dirty.clear(); await open(() => athletes());
        }, { class: "btn small danger" }) : null)),
    ];

    // All four are built once and shown in turn, so nothing typed is lost between them. The chat only counts as read when it's showing.
    const fresh = unread.get(id) ? badge(unread.get(id)) : null;
    const talk = thread(p, parents, () => { fresh?.remove(); countNew().catch(() => {}); });
    const parts = { calendar: calendar(), training: trainingTab(), chat: [talk, h("div", { class: "chat-tools" }, deleteChat(p, talk))], account: accountTab() };
    const panels = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, h("div", { class: `panel-${k}`, hidden: k !== view }, v)]));
    const nav = h("div", { class: "subtabs", role: "group", "aria-label": "Athlete sections" }, [["calendar", "Calendar"], ["training", "Training"], ["chat", ["Chat", fresh]], ["account", "Account"]].map(([k, text]) =>
      h("button", { type: "button", "data-k": k, "aria-pressed": String(k === view), onclick: () => { for (const x in panels) panels[x].hidden = x !== k; for (const b of nav.children) b.setAttribute("aria-pressed", String(b.dataset.k === k)); } }, text)));
    return [back("Athletes", athletes),
      h("header", { class: "person-top" }, face(p), h("div", {}, h("h2", {}, p.full_name || p.email), h("p", { class: "meta" }, [p.team, p.sport, p.position, p.grad_year && `Class of ${p.grad_year}`].filter(Boolean).join(", ") || p.email)), state),
      nav, Object.values(panels)];
  }

  // ---------- Programs ----------
  // Asks first, then deletes a template. Athletes have their own copies, so nothing leaves their calendars.
  const deleteTemplate = async (x) => {
    const [mods, next] = await Promise.all([sb.from("program_modules").select("id").eq("program_id", x.id).then(ok), sb.from("invites").select("full_name").eq("program_id", x.id).is("used_at", null).then(ok)]), n = mods.length;
    if (!await ask(`Delete ${x.title}?`, `${n ? `This deletes the template and its ${n} workout${n === 1 ? "" : "s"}.` : "This template is empty."} It can't be undone. Athletes who already have this program keep it.${next.length ? ` ${next.map((i) => i.full_name).join(", ")} ${next.length === 1 ? "was" : "were"} going to start with it and will need another one.` : ""}`, [[true, "Delete program", true]])) return false;
    ok(await sb.from("programs").delete().eq("id", x.id).select("id").single());
    toast("Program deleted."); return true;
  };
  async function programs() {
    const list = await loadPrograms(), { tracks, rest } = tracksOf(list);
    const title = h("input", { required: true, maxlength: 160, placeholder: "Off-season strength, 4 days" });
    // "Late May to early June. ..." without the "6 weeks." in front, since the length is shown beside the name.
    const about = (x) => (x.summary ?? "").replace(/^\d+ weeks\.\s*/, "") || `Updated ${fmtTime(x.updated_at)}`;
    const line = (x) => h("div", { class: "item wraps" }, h("button", { type: "button", class: "grow plain", onclick: () => open(() => builder(x.id, programs)) }, h("strong", {}, x.short ? `${x.n}. ${x.short}` : x.title), h("small", { class: "about" }, x.weeks ? h("b", {}, `${x.weeks} week${x.weeks === 1 ? "" : "s"}, ${x.workouts} workouts. `) : "Empty. ", about(x))),
      h("span", { class: "pair-btns" }, small("Duplicate", async () => { const id = ok(await sb.rpc("copy_program", { p_program: x.id, p_title: `${x.title} copy`.slice(0, 160) })); await open(() => builder(id, programs)); }, { "aria-label": `Duplicate ${x.title}` }),
        // The row goes away in place, so the list doesn't jump back to the top.
        small("Delete", async (b) => { if (await deleteTemplate(x)) { b.closest(".item").remove(); if (!document.querySelector("main .list .item")) await open(programs); } }, { class: "btn small danger", "aria-label": `Delete ${x.title}` })));
    return [h("h2", {}, "Programs"), h("p", { class: "meta" }, "Write it once here, then add it to an athlete's calendar. Programs with the same name and a number, like High School 1, 2 and 3, line up into a year."),
      tracks.map((t) => h("details", { class: "card yr-track" }, h("summary", {}, h("span", { class: "yr-top" }, h("strong", {}, t.name), h("small", {}, `${t.blocks.length} programs, ${t.weeks} weeks`), strip(t.blocks.map((b) => ({ name: b.short, weeks: b.weeks }))))),
        h("div", { class: "actions" }, h("button", { type: "button", class: "btn", onclick: () => open(() => yearPage(t.name)) }, "Add to a calendar")), h("div", { class: "list" }, t.blocks.map(line)))),
      rest.length ? [tracks.length ? h("h3", {}, "Other programs") : null, h("div", { class: "list" }, rest.map(line))] : list.length ? null : empty("No programs yet."),
      h("form", { class: "card", onsubmit: act(async () => { const { id } = ok(await sb.from("programs").insert({ title: title.value.trim() }).select("id").single()); await open(() => builder(id, programs)); }) }, field("New program", title), h("button", { class: "btn", type: "submit" }, "Create program"))];
  }

  async function builder(id, from, week = 1) {
    const here = (w = week) => () => builder(id, from, w);
    const [p, mods, lib] = await Promise.all([
      sb.from("programs").select("*").eq("id", id).single().then(ok),
      sb.from("program_modules").select("*").eq("program_id", id).order("week").order("day").order("position").then(ok),
      sb.from("exercises").select("id, name").order("name").then(ok),
    ]);
    const weeks = Math.max(1, ...mods.map((m) => m.week)), shown = mods.filter((m) => m.week === week);
    const rows = shown.length ? ok(await sb.from("module_exercises").select("*").in("module_id", shown.map((m) => m.id)).order("position")) : [];
    const byName = new Map(lib.map((e) => [e.name.toLowerCase(), e.id])), nameOf = new Map(lib.map((e) => [e.id, e.name]));
    const title = h("input", { value: p.title, required: true, maxlength: 160 }), start = p.athlete_id ? dateField("First day (week 1, day 1)", p.starts_on) : null;
    const addSession = (day) => act(async () => {
      const position = Math.max(-1, ...mods.map((m) => m.position)) + 1;
      ok(await sb.from("program_modules").insert({ program_id: id, week, day, position, title: `Day ${day}` }).select("id").single());
      await open(here());
    });

    const sessionCard = (m) => {
      const key = m.id, touch = () => { dirty.add(key); save.textContent = "Save changes"; save.classList.remove("secondary"); };
      let items = rows.filter((r) => r.module_id === m.id).map((r) => ({ ...r, name: nameOf.get(r.exercise_id) ?? "" }));
      const mt = h("input", { value: m.title, required: true, maxlength: 160 }), day = h("select", {}, options(DAYS, String(m.day))), kind = h("select", {}, options(KINDS, m.kind)), notes = h("textarea", { value: m.notes ?? "", maxlength: 2000 });
      const list = h("div", {});
      const cell = (r, k, label, a = {}) => field(label, h("input", { value: r[k] ?? "", oninput: (e) => { r[k] = e.target.value; touch(); }, ...a }));
      const draw = () => {
        const tag = labels(items);
        list.replaceChildren(...items.map((r, i) => h("div", { class: "ex" },
          h("div", { class: "exhead" }, h("span", { class: "tag" }, tag[i]),
            h("select", { "aria-label": "Block", onchange: (e) => { r.block = e.target.value; touch(); draw(); } }, options("ABCDEFGHIJ".split(""), r.block)),
            h("span", { class: "grow" }),
            h("button", { type: "button", class: "link", "aria-label": "Move up", disabled: i === 0, onclick: () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; touch(); draw(); } }, "↑"),
            h("button", { type: "button", class: "link", "aria-label": "Move down", disabled: i === items.length - 1, onclick: () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; touch(); draw(); } }, "↓"),
            h("button", { type: "button", class: "link", onclick: () => { items.splice(i, 1); touch(); draw(); } }, "Remove")),
          h("div", { class: "exgrid" }, cell(r, "name", "Exercise", { list: "lib", required: true, maxlength: 120 }), cell(r, "sets", "Sets", { type: "number", min: 1, max: 20 }), cell(r, "reps", "Reps", { maxlength: 40, placeholder: "5 or 6 / leg" }), cell(r, "load", "Load", { maxlength: 80, placeholder: "80%, RPE 7" }), cell(r, "tempo", "Tempo", { maxlength: 20 }), cell(r, "rest_seconds", "Rest (sec)", { type: "number", min: 0, max: 900 }), cell(r, "notes", "Notes", { maxlength: 1000 })))));
      };
      draw();
      const save = h("button", { class: "btn secondary", type: "submit" }, "Saved");
      for (const i of [mt, day, kind, notes]) i.addEventListener("input", touch);
      const n = (v) => (v === "" || v == null ? null : Number(v)), s = (v) => (v == null || String(v).trim() === "" ? null : String(v).trim());
      return h("form", { class: "card session", onsubmit: act(async () => {
        const unknown = [...new Set(items.map((r) => r.name.trim()).filter((x) => !byName.has(x.toLowerCase())))];
        if (unknown.length) {
          if (!confirm(`Not in your exercise library yet: ${unknown.join(", ")}. Add ${unknown.length > 1 ? "them" : "it"}?`)) return;
          for (const name of unknown) if (!byName.has(name.toLowerCase())) { const e = ok(await sb.from("exercises").insert({ name, category: "strength" }).select("id, name").single()); byName.set(name.toLowerCase(), e.id); nameOf.set(e.id, e.name); }
        }
        const moved = Number(day.value) !== m.day;
        ok(await sb.rpc("save_session", { p_module: m.id, p_title: mt.value.trim(), p_day: Number(day.value), p_kind: kind.value, p_notes: notes.value.trim(),
          p_rows: items.map((r) => ({ id: r.id ?? null, exercise_id: byName.get(r.name.trim().toLowerCase()), block: r.block, sets: n(r.sets), reps: s(r.reps), load: s(r.load), tempo: s(r.tempo), rest_seconds: n(r.rest_seconds), notes: s(r.notes) })) }));
        dirty.delete(key);
        // Reload the rows so newly added ones pick up their ids.
        items = ok(await sb.from("module_exercises").select("*").eq("module_id", m.id).order("position")).map((r) => ({ ...r, name: nameOf.get(r.exercise_id) ?? "" }));
        m.day = Number(day.value); draw(); save.textContent = "Saved"; save.classList.add("secondary"); toast("Session saved.");
        if (moved && !dirty.size) await open(here());
      }) },
        h("div", { class: "grid3" }, field("Session", mt), field("Day", day), field("Type", kind)),
        p.starts_on ? h("p", { class: "meta" }, fmt(sessionDate(p, m))) : null,
        list,
        h("div", { class: "actions" }, h("button", { type: "button", class: "btn secondary small", onclick: () => { items.push({ block: items.at(-1)?.block ?? "A", name: "", sets: 3 }); touch(); draw(); list.lastElementChild.querySelector("input").focus(); } }, "Add exercise")),
        field("Notes for the athlete", notes),
        h("div", { class: "actions" }, save, h("button", { type: "button", class: "link", onclick: act(async () => { if (!confirm(`Delete ${m.title}? Anything already logged is kept.`)) return; ok(await sb.from("program_modules").delete().eq("id", m.id)); dirty.delete(key); await open(here()); }) }, "Delete session")));
    };

    const nextDay = DAYS.map(([d]) => Number(d)).find((d) => !shown.some((m) => m.day === d)) ?? 7;
    const target = weeks + 1;
    return [
      back(p.athlete_id ? "Athlete" : "Programs", from), h("h2", {}, p.title),
      h("form", { class: "card", onsubmit: act(async () => { ok(await sb.from("programs").update({ title: title.value.trim(), ...(p.athlete_id && { starts_on: start.value() }) }).eq("id", id).select().single()); toast("Saved."); await open(here()); }) },
        h("div", { class: "grid2" }, field("Program name", title), start?.el),
        h("div", { class: "actions" }, h("button", { class: "btn secondary", type: "submit" }, "Save name and date"),
          p.athlete_id ? h("button", { type: "button", class: `btn ${p.is_published ? "secondary" : ""}`, onclick: act(async () => { if (dirty.size) throw new Error("Save your session changes first."); ok(await sb.from("programs").update({ is_published: !p.is_published }).eq("id", id).select().single()); toast(p.is_published ? "Hidden from the athlete." : "Published. The athlete can see it now."); await open(here()); }) }, p.is_published ? "Hide from athlete" : "Publish to athlete") : null,
          small("Change history", () => open(() => history(p, here()))),
          p.athlete_id ? null : small("Delete program", async () => { if (await deleteTemplate(p)) { dirty.clear(); await open(programs); } }, { class: "btn small danger" }))),
      h("div", { class: "tabs weeks" }, Array.from({ length: weeks }, (_, i) => h("button", { type: "button", "aria-pressed": String(i + 1 === week), onclick: () => open(here(i + 1)) }, `Week ${i + 1}`)),
        week <= weeks && weeks < 52 ? h("button", { type: "button", onclick: () => open(here(target)) }, "+ Week") : null),
      week > weeks ? h("p", { class: "meta" }, `Week ${week} is empty. Add a session, or copy last week.`) : null,
      shown.map(sessionCard),
      h("div", { class: "actions" }, small("Add session", addSession(nextDay)),
        shown.length && weeks < 52 ? small(`Copy this week to week ${target}`, async () => { if (dirty.size) throw new Error("Save your session changes first."); ok(await sb.rpc("copy_week", { p_program: id, p_from: week, p_to: target })); toast(`Copied to week ${target}.`); await open(here(target)); }) : null,
        !shown.length && week > 1 && mods.some((m) => m.week === week - 1) ? small(`Copy week ${week - 1} here`, async () => { ok(await sb.rpc("copy_week", { p_program: id, p_from: week - 1, p_to: week })); await open(here()); }) : null),
      h("datalist", { id: "lib" }, options(lib.map((e) => e.name))),
    ];
  }

  async function history(p, from) {
    const list = ok(await sb.from("program_changes").select("*, who:profiles!program_changes_changed_by_fkey(full_name)").eq("program_id", p.id).order("changed_at", { ascending: false }).order("id", { ascending: false }).limit(200));
    const NAMES = { sets: "sets", reps: "reps", load: "load", tempo: "tempo", rest_seconds: "rest", notes: "notes", block: "block", position: "order", title: "name", day: "day", kind: "type", is_published: "published", starts_on: "first day", exercise_id: "exercise" };
    const show = (k, v) => (k === "exercise_id" ? "changed" : v === true ? "yes" : v === false ? "no" : v ?? "blank");
    const detail = (c) => c.action !== "changed" ? (c.entity === "exercise" ? dose(c.after ?? c.before ?? {}) : "") : Object.keys(NAMES).filter((k) => JSON.stringify(c.before?.[k]) !== JSON.stringify(c.after?.[k])).map((k) => k === "exercise_id" ? "exercise swapped" : `${NAMES[k]}: ${show(k, c.before?.[k])} to ${show(k, c.after?.[k])}`).join(", ");
    return [back("Program", from), h("h2", {}, "Change history"), h("p", { class: "meta" }, p.title),
      list.length ? h("div", { class: "list" }, list.map((c) => h("div", { class: "item" }, h("span", { class: "grow" }, h("strong", {}, `${c.action[0].toUpperCase()}${c.action.slice(1)}: ${c.label ?? c.entity}`), h("small", {}, detail(c))), h("small", {}, `${fmtTime(c.changed_at)}${c.who?.full_name ? `, ${c.who.full_name}` : ""}`)))) : empty("No changes yet.")];
  }

  // ---------- Exercises ----------
  const LEVELS = ["beginner", "intermediate", "advanced"], cap = (x) => x[0].toUpperCase() + x.slice(1);
  const find = { q: "", cat: "", type: "" }; // Kept so the list looks the same after editing an exercise.
  async function exercises() {
    const list = ok(await sb.from("exercises").select("*").order("name"));
    const body = h("div", { class: "list" }), count = h("p", { class: "meta", role: "status" });
    const draw = () => {
      const words = find.q.toLowerCase().split(/\s+/).filter(Boolean);
      const shown = list.filter((e) => (!find.cat || e.category === find.cat) && (!find.type || TYPES[find.type](e)) && words.every((w) => [e.name, ...e.primary_muscles, ...e.equipment, ...Object.keys(TYPES).filter((t) => TYPES[t](e)), TYPES["Medicine ball"](e) ? "med ball" : ""].join(" ").toLowerCase().includes(w)));
      count.textContent = shown.length === 1 ? "1 exercise" : `${shown.length} exercises`;
      body.replaceChildren(...shown.map((e) => h("button", { type: "button", class: "item", onclick: () => open(() => exercise(e)) },
        h("span", { class: "grow" }, h("strong", {}, e.name), h("small", {}, [cap(e.category), cap(e.level), e.primary_muscles.slice(0, 3).join(", ")].filter(Boolean).join(", "))), e.video_url ? h("small", {}, "Video") : null)));
      if (!shown.length) body.append(empty("Nothing matches. Try another word or filter."));
    };
    const search = h("input", { type: "search", value: find.q, placeholder: "Name, muscle or equipment", oninput: (e) => { find.q = e.target.value; draw(); } });
    const cat = h("select", { onchange: (e) => { find.cat = e.target.value; draw(); } }, options([["", "All"], ...CATEGORIES.filter((c) => list.some((e) => e.category === c)).map((c) => [c, cap(c)])], find.cat));
    const type = h("select", { onchange: (e) => { find.type = e.target.value; draw(); } }, options([["", "All"], ...Object.keys(TYPES).filter((t) => list.some(TYPES[t])).map((t) => [t, t])], find.type));
    if (cat.value !== find.cat) find.cat = "";
    if (type.value !== find.type) find.type = "";
    draw();
    return [h("h2", {}, "Exercise library"), h("div", { class: "actions" }, small("Add exercise", () => open(() => exercise({})))),
      list.length ? [field("Search", search), h("div", { class: "grid2 pair" }, field("Type", type), field("Category", cat)), count, body] : empty("Empty for now. You can also type a new exercise straight into a program.")];
  }
  function exercise(e) {
    const name = h("input", { value: e.name ?? "", required: true, maxlength: 120 }), cat = h("select", {}, options(CATEGORIES.map((c) => [c, cap(c)]), e.category ?? "strength")), level = h("select", {}, options(LEVELS.map((l) => [l, cap(l)]), e.level ?? "beginner"));
    const muscles = h("input", { value: (e.primary_muscles ?? []).join(", "), placeholder: "Quads, Glutes" }), gear = h("input", { value: (e.equipment ?? []).join(", "), placeholder: "Barbell, Rack" });
    const steps = h("textarea", { value: e.instructions ?? "", rows: 5, maxlength: 4000 }), cues = h("textarea", { value: (e.coaching_cues ?? []).join("\n"), rows: 4 });
    const why = h("textarea", { value: e.purpose ?? "", rows: 2, maxlength: 600 }), wrong = h("textarea", { value: (e.common_mistakes ?? []).join("\n"), rows: 3 }), easier = h("input", { value: e.easier ?? "", maxlength: 600 }), harder = h("input", { value: e.harder ?? "", maxlength: 600 });
    const video = h("input", { type: "url", value: e.video_url ?? "", pattern: "https://.*", placeholder: "https://", title: "A link starting with https://" });
    const split = (text, by, what) => { const x = text.split(by).map((y) => y.trim()).filter(Boolean); if (x.length > 12) throw new Error(`Keep it to 12 ${what} or fewer.`); return x; };
    const link = (href, text) => h("a", { href, target: "_blank", rel: "noopener" }, text);
    return [back("Exercises", exercises), h("h2", {}, e.id ? e.name : "New exercise"),
      e.video_url || e.source_url ? h("p", { class: "links" }, e.video_url ? link(e.video_url, "Watch the video") : null, e.source_url ? link(e.source_url, `Reference: ${e.source_name ?? "source"}`) : null) : null,
      h("form", { class: "card", onsubmit: act(async () => {
        const v = { name: name.value.trim(), category: cat.value, level: level.value, primary_muscles: split(muscles.value, ",", "muscles"), equipment: split(gear.value, ",", "pieces of equipment"), instructions: steps.value.trim() || null, video_url: video.value.trim() || null, coaching_cues: split(cues.value, "\n", "cues"), purpose: why.value.trim() || null, common_mistakes: split(wrong.value, "\n", "mistakes"), easier: easier.value.trim() || null, harder: harder.value.trim() || null };
        ok(await (e.id ? sb.from("exercises").update(v).eq("id", e.id) : sb.from("exercises").insert(v)).select().single()); toast("Exercise saved."); await open(exercises);
      }) }, field("Name", name), h("div", { class: "grid2" }, field("Category", cat), field("Level", level)), h("div", { class: "grid2" }, field("Muscles, separated by commas", muscles), field("Equipment, separated by commas", gear)),
        field("Why we do it", why), field("How to do it, one step per line", steps), field("Coaching cues, one per line", cues), field("Common mistakes, one per line", wrong), field("Easier option", easier), field("Harder option", harder), field("Video link", video),
        h("div", { class: "actions" }, h("button", { class: "btn", type: "submit" }, "Save exercise"), e.id ? h("button", { type: "button", class: "link", onclick: act(async () => { if (!confirm(`Remove ${e.name}?`)) return; ok(await sb.from("exercises").delete().eq("id", e.id)); await open(exercises); }) }, "Remove") : null))];
  }

  await open(athletes);
}
