import { sb, ok, h, field, options, empty } from "./lib.js?v=4";
import { athleteApp } from "./athlete.js?v=34";
import { coachApp } from "./coach.js?v=35";

const root = document.getElementById("app");
// Opening moment: the BTL mark draws itself on every sign-in and refresh, while the training loads behind it.
function splash() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const t = document.createElement("template"), shown = Date.now();
  t.innerHTML = '<div class="ax-splash" aria-hidden="true"><svg viewBox="0 0 48 48"><rect class="l" x="3" y="8" width="3.5" height="32" rx="1.75" fill="#5cc8ff"/><rect class="r" x="41.5" y="8" width="3.5" height="32" rx="1.75" fill="#5cc8ff"/><text x="24" y="31.5" text-anchor="middle" font-family="Oswald, sans-serif" font-weight="600" font-size="19" letter-spacing="0.4" fill="#ffffff">BTL</text></svg></div>';
  const el = t.content.firstChild;
  document.body.append(el);
  document.body.classList.add("splashing"); // the screen behind waits, then builds in as the mark fades
  return () => setTimeout(() => { el.classList.add("out"); document.body.classList.remove("splashing"); setTimeout(() => el.remove(), 500); }, Math.max(0, 1150 - (Date.now() - shown)));
}
let lift = () => {};
const leave = () => location.replace("login.html");
const signOut = async () => { await sb.auth.signOut({ scope: "local" }); leave(); };
document.getElementById("sign-out").addEventListener("click", signOut);

try {
  const { data } = await sb.auth.getSession();
  if (!data.session) leave();
  else {
    lift = splash();
    const uid = data.session.user.id;
    const profile = ok(await sb.from("profiles").select("*").eq("id", uid).single());
    document.getElementById("who").textContent = profile.full_name || profile.email;
    document.getElementById("billing-link").hidden = profile.role !== "client"; // paused members can still cancel. Inside the athlete app, Profile has billing and signing out, so athlete.css hides these two.
    if (profile.is_suspended) root.replaceChildren(empty("This account is paused. Contact Charlie to turn it back on."));
    else if (profile.role !== "client") await coachApp(root, profile);
    else {
      const links = ok(await sb.from("guardian_links").select("athlete_id").eq("guardian_id", uid).eq("status", "active"));
      if (profile.date_of_birth || !links.length) {
        if (profile.date_of_birth) await athleteApp(root, { athlete: profile, readOnly: false, signOut });
        else root.replaceChildren(empty("You're set up. Your athlete's program appears here once they finish setting up their own account."));
      } else {
        const kids = ok(await sb.from("profiles").select("id, full_name, email, phone, date_of_birth, school, grad_year, sport, position, team").in("id", links.map((l) => l.athlete_id)).order("full_name"));
        const body = h("div", {});
        const show = (id) => athleteApp(body, { athlete: kids.find((k) => k.id === id), readOnly: true, signOut });
        root.replaceChildren(kids.length > 1 ? field("Athlete", h("select", { onchange: (e) => show(e.target.value) }, options(kids.map((k) => [k.id, k.full_name])))) : h("p", { class: "meta" }, `Viewing ${kids[0].full_name}'s training`), body);
        await show(kids[0].id);
      }
    }
  }
} catch (e) {
  root.replaceChildren(empty(e.message), h("button", { class: "btn", type: "button", onclick: () => location.reload() }, "Try again"));
} finally { lift(); }
