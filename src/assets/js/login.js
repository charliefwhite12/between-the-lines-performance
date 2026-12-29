import { sb, account, useSession } from "./app/lib.js?v=4";

const form = document.getElementById("login-form");
const status = document.getElementById("login-status");
const button = form.querySelector("button[type=submit]");
const setStatus = (text, kind = "") => { status.textContent = text; status.className = `status ${kind}`; };

// Emails about a plan link to the Billing page, so signing in from there goes back to it.
const next = new URLSearchParams(location.search).get("next") === "billing" ? "billing.html" : "app.html";
const { data } = await sb.auth.getSession();
if (data.session) location.replace(next);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  button.disabled = true;
  setStatus("Signing in…");
  try {
    await useSession(await account("sign-in", { email: form.email.value, password: form.password.value }));
    location.replace(next);
  } catch (e) {
    const mins = Math.ceil((e.retryAfter ?? 0) / 60);
    setStatus(e.status === 429 ? `Too many sign-in attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.` : e.message, "error");
    button.disabled = false;
  }
});
