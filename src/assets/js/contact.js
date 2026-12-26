import { CONFIG } from "./config.js?v=3";

const form = document.getElementById("inquiry-form");
const status = document.getElementById("inquiry-status");
const button = form.querySelector("button[type=submit]");

function setStatus(text, kind, link) {
  status.textContent = text;
  status.className = `status ${kind ?? ""}`;
  if (link) {
    const a = document.createElement("a");
    a.href = link;
    a.textContent = CONFIG.contactEmail;
    status.append(" ", a);
  }
}

// An email to the business with everything the visitor typed already filled in.
function emailLink(data, topic) {
  const body = `${data.message}\n\nName: ${data.name}\nEmail: ${data.email}\nAbout: ${topic}`;
  return `mailto:${CONFIG.contactEmail}?subject=${encodeURIComponent(data.subject)}&body=${encodeURIComponent(body)}`;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  for (const el of form.querySelectorAll("input:not([name=website]), textarea")) el.value = el.value.trim();
  if (!form.reportValidity()) {
    setStatus("Check the highlighted field, then send again.", "error");
    return;
  }

  const data = Object.fromEntries(new FormData(form));
  if (data.website) return; // honeypot: only bots fill this in
  const topic = form.category.selectedOptions[0].textContent;
  const link = emailLink(data, topic);

  button.disabled = true;
  setStatus("Sending…");
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 20000);
  try {
    // Saves the message and emails it to the business. Answers true only once the email is on its way.
    const res = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/send_inquiry`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: CONFIG.supabasePublishableKey },
      body: JSON.stringify({
        p_name: data.name,
        p_email: data.email,
        p_category: data.category,
        p_subject: data.subject,
        p_message: data.message,
      }),
      signal: abort.signal,
    });
    if (!res.ok || (await res.json()) !== true) throw new Error("not sent");
    form.reset();
    // The server emails the consent form for these two topics.
    const training = ["program", "subscription"].includes(data.category);
    setStatus(training ? "Message sent. Charlie will reply by email. Look for a consent form in your inbox too. It has to be signed before you get app access." : "Message sent. Charlie will reply by email.", "ok");
  } catch {
    // What they typed stays in the form, and the link carries it into an email.
    setStatus("Message not sent. Try again, or email it to", "error", link);
  } finally {
    clearTimeout(timer);
    button.disabled = false;
  }
});
