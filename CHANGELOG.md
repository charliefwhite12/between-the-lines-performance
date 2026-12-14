# Changelog

All releases of the Between the Lines Performance website. Branch and version rules: [docs/BRANCHING.md](docs/BRANCHING.md).

## Unreleased

- `feature/supabase-login`: add athlete sign-in and prescribed programs to the live site, using the Supabase backend.

## v1.2-backend: exercise database, Stripe payments, mobile/web rules (unreleased)

- Source branch: `claude/project-thread-2wqd3o` (built on `import/v1.1-backend`)
- Exercise library and per-module workouts, with access rules and a 31-exercise starter list.
- Stripe Checkout, customer portal and a signature-verified webhook that grants and removes program access.
- Mobile/web layout rules and app-screen ↔ web-page map, served at `/v1/config`.
- Automatic backend tests on GitHub (34 Worker tests, 21 database test groups).
- Scope and to-do list: `docs/BACKEND-SCOPE.md`.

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
