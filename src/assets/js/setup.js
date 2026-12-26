import { account, forms, useSession } from "./app/lib.js?v=4";

const $ = (id) => document.getElementById(id);
const [token, fresh] = location.hash.slice(1).split("."); // "new" marks a link from a signed consent form
const form = $("setup-form");

try {
  const i = await account("peek", { token });
  // The database won't create an athlete's account without a signed form, so signing comes before the password.
  const unsigned = i.purpose === "invite" && !i.waiting_for_parent ? (await forms("needed", { invite: token }).catch(() => ({}))).needed : false;
  $("username").value = i.email;
  if (i.purpose === "reset" && fresh) {
    $("setup-title").textContent = "Choose your\u00a0password";
    $("setup-intro").textContent = `Hi ${i.name}. Your account is ready. You'll log in with ${i.email}.`;
  } else if (i.purpose === "reset") {
    $("setup-title").textContent = "Choose a new password";
    $("setup-intro").textContent = `For ${i.email}`;
  } else if (i.waiting_for_parent) {
    $("setup-intro").textContent = `Hi ${i.name}. Your parent or guardian needs to approve your account first, using the link Charlie sent them. Open this link again after that.`;
  } else if (i.kind === "parent") {
    $("setup-title").textContent = fresh ? "Your parent\u00a0login" : `Approve ${i.athlete_name}'s account`;
    $("setup-intro").textContent = `Your own sign-in will be ${i.email}. You'll be able to see ${i.athlete_name}'s program, training logs and feedback.`;
    $("consent-row").hidden = false;
    $("consent").required = true;
  } else $("setup-intro").textContent = `Hi ${i.name}. You'll sign in with ${i.email}.`;
  if (i.has_account && i.kind === "parent") {
    $("password-label").textContent = "Your current password";
    $("password-hint").textContent = "You already have an account, so use the password you sign in with.";
    $("password").autocomplete = "current-password";
  } else $("password").minLength = 10;
  form.hidden = i.waiting_for_parent || !!unsigned;
  if (unsigned) {
    const go = document.createElement("button");
    go.type = "button"; go.className = "btn"; go.textContent = "Fill out the form";
    $("setup-title").textContent = "First, the consent\u00a0form";
    $("setup-intro").textContent = i.kind === "parent" ? `${i.athlete_name} needs a signed consent and liability form before training. It takes about 5\u00a0minutes, then you can approve the\u00a0account.` : `Hi ${i.name}. We need your signed consent and liability form before you get access. It takes about 5\u00a0minutes, then you can choose your\u00a0password.`;
    go.addEventListener("click", async () => {
      go.disabled = true;
      try {
        const { token: t } = await forms("start", { invite: token });
        if (t) location.assign(`consent.html#${t}.${token}`); // the form leads back to this link
        else location.reload();
      } catch (e) { $("setup-intro").textContent = e.message; go.disabled = false; }
    });
    form.before(go);
  }
} catch (e) {
  $("setup-intro").textContent = e.message;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const button = form.querySelector("button");
  button.disabled = true;
  $("setup-status").className = "status";
  $("setup-status").textContent = "Saving…";
  try {
    await useSession(await account("accept", { token, password: $("password").value, consent: $("consent").checked }));
    location.replace("app.html");
  } catch (e) {
    $("setup-status").textContent = e.message;
    $("setup-status").className = "status error";
    button.disabled = false;
  }
});
