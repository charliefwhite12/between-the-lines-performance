import { CONFIG } from "./config.js";

const form = document.getElementById("inquiry-form");
const status = document.getElementById("inquiry-status");
const button = form.querySelector("button[type=submit]");

function setStatus(text, kind) {
  status.textContent = text;
  status.className = `status ${kind ?? ""}`;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const captchaToken = data["cf-turnstile-response"];
  if (!captchaToken) {
    setStatus("Complete the security check, then send again.", "error");
    return;
  }

  button.disabled = true;
  setStatus("Sending…");
  try {
    const res = await fetch(`${CONFIG.gatewayUrl}/v1/inquiries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: data.name,
        email: data.email,
        category: data.category,
        subject: data.subject,
        message: data.message,
        website: data.website, // honeypot
        captchaToken,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      form.reset();
      setStatus("Message sent. Charlie will reply by email.", "ok");
    } else if (res.status === 429) {
      setStatus("Too many messages from this connection. Try again in a minute.", "error");
    } else {
      setStatus(body.message ?? "Message not sent. Check the form and try again.", "error");
    }
  } catch {
    setStatus("Message not sent: no connection to the server. Try again shortly.", "error");
  } finally {
    button.disabled = false;
    window.turnstile?.reset();
  }
});
