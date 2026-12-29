# Changelog

All releases of the Between the Lines Performance website. Branch and version rules: [docs/BRANCHING.md](docs/BRANCHING.md).

## Unreleased

- `feature/supabase-login`: add athlete sign-in and prescribed programs to the live site, using the Supabase backend.

## v2.9: training planned around games

- Source branch: `claude/project-thread-aqtzcv`
- Athletes add games, tournaments and showcases in the **Schedule** tab. A club adds its own from a private link (`club.html`) with no account. Charlie can add them too.
- The app suggests rest, moved or lighter workouts around each date. Nothing changes until Charlie approves it, and every change can be undone.
- **Programs** groups the numbered programs into years. A full year goes on one athlete's or a whole team's calendar in one step.

## v2.8: onboarding emails in order

- Source branch: `claude/project-thread-snp7at`
- Order for everyone, whether they wrote in or Charlie added them: the paperwork by email, the signed form to Charlie and the signer, then an email to create a password. Before, adding an athlete sent one link for both the form and the password.
- The paperwork email carries the consent form, terms, privacy policy and policies as PDFs. The signed form is a PDF too, saved on the athlete's account under **Paperwork**.
- **Send paperwork** on an athlete's Account tab sends the form to someone who already has an account.
- New look for all the onboarding emails.

## v2.7: New Jersey and Maryland on the consent form

- Source branch: `claude/project-thread-snp7at`
- The consent form covers in-person training in New Jersey and Maryland and says which state's law applies (wording version 3, still not reviewed by an attorney).

## v2.6: training in New Jersey and Maryland

- Source branch: `claude/project-thread-q6qy3m`
- The website says in-person training happens in New Jersey and Maryland.
- The terms, privacy and policies pages name both states. The law of the state where the athlete trains in person applies, and New Jersey law applies to online-only training. No attorney has reviewed this.

## v2.5: both sign, automatic accounts

- Source branch: `claude/project-thread-snp7at`
- Under 18, the athlete and a parent or guardian both enter their details and sign the consent form.
- Submitting the form creates the athlete's account and emails a link to log in. A parent gets their own login. **Give access** stays as a fallback.
- The form names Between The Lines Performance LLC (wording version 2, still not reviewed by an attorney).

## v2.4: Billing page

- Source branch: `claude/project-thread-gimtc2`
- Members and parents get a Billing page (`billing.html`) with their plan, next charge, payments, a card update link and a Cancel plan button. Cancelling takes two taps, keeps access to the end of the paid time and is confirmed by email.
- Stripe is not connected yet, so the page says there's no plan. How to connect it: `supabase/README.md`.

## v2.3: company name on the legal pages

- Source branch: `claude/project-thread-q6qy3m`
- The terms, privacy and policies pages name Between The Lines Performance LLC, a New Jersey company, instead of Charlie personally. The pages are still drafts that no attorney has reviewed.
- The website says the business is based in New Jersey instead of Baltimore. The terms still follow Maryland law until an attorney decides whether that should change.

## v2.2: free exercise videos

- Source branch: `claude/project-thread-olbp3v`
- `videos.html` lists every exercise video, and anyone can watch without an account. YouTube doesn't allow charging people to watch its embedded player.
- In the training app, "Video & form" plays the same video in place, above the cues and steps.
- Visitors can read six columns of published exercises with a video, and nothing else in the database.

## v2.1: consent form before athlete access

- Source branch: `claude/project-thread-snp7at`
- Someone who asks about coaching or membership on the contact page is emailed a private link to the consent and liability form (`consent.html`).
- An athlete's account can't be created until the form is signed. Under 18, a parent or guardian has to sign.
- The coach side lists sent and signed forms, with a Give access button once a form is signed.
- Live and switched on December 26, 2026, with draft wording that no attorney has reviewed. How to replace the wording or switch it off: `supabase/README.md`.

## v2.0: website and training app redesign

- Source branch: `claude/project-thread-spfyv8`
- The live static site and training app now live in this repo under `src/` (first commit is the site exactly as deployed on December 22, 2026).
- One blue hue everywhere, tinted shadows, eased gradients and slashed zeros.
- Hairlines and boxes removed, clearer heading sizes and more space on every page, the athlete side and the coach side.
- Lines break at natural points on phones and computers, on every page and in the app. No word is left alone on a last line where it can be avoided.
- Page-opening motion on every page, with overlapping pieces fading as one group. Reduced-motion settings are respected.
- Urgency in words: due and late workouts for athletes, last-active and program-end dates for coaches.
- Page descriptions, share tags, a share preview image and site icons.
- Photo carousels keep rolling when the mouse is over them.
- Progress graphs read the whole history and compare with the first day logged. Suggested weights follow swapped exercises, keep small lifts climbing and stay under a weight that was missed. Checks: `node --test tests/*.test.mjs`.

## v1.1-backend: Supabase backend and Cloudflare gateway

- Source branch: `import/v1.1-backend`
- Supabase schema and policies for athlete accounts and prescribed programs.
- Cloudflare Worker security gateway (`btl-gateway`) with 17 automated tests.
- Not yet connected to the live site.

## v1.0-live-site: live Vercel site

- Source branch: `import/v1.0-live-site`
- Next.js site: home, about, contact, partnerships, training system.
- Glossy dark design with a hero video loop (drone turf fields and an empty weight room, all cleared for commercial use).
- Known gaps: About page still has "Founder Name" placeholders, and the "Our Approach" button links to /approach, which doesn't exist.

## Variants (not released)

- `variant/plain-static`: plain HTML/CSS version with no video, built alongside the backend. Kept for reference.
