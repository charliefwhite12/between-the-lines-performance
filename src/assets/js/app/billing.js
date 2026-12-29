// The Billing page. Emails about a plan link here, so it stays its own address. The same plans also show in the athlete app's Profile.
import { sb } from "./lib.js?v=4";
import { showBilling } from "./billing-view.js?v=1";

const root = document.getElementById("app");
root.classList.add("bill");
document.getElementById("sign-out").addEventListener("click", async () => { await sb.auth.signOut({ scope: "local" }); location.replace("login.html"); });
const { data } = await sb.auth.getSession();
if (!data.session) location.replace("login.html?next=billing");
else { document.getElementById("who").textContent = data.session.user.email; await showBilling(root, "Billing"); }
