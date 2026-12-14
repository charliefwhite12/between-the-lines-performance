# Mobile and web rules

How Between the Lines looks and behaves on a phone versus a computer, and how a
future phone app maps onto the website. The machine-readable copy is served by the
gateway at `GET /v1/config` (source: `backend/worker/src/platform.ts`). Change both
together.

## Screen sizes

| Name | Width from | Navigation | Notes |
|---|---|---|---|
| phone | 0 px | Menu button (top right) opening a full-screen menu | One column. Sign in and Contact stay visible in the menu. |
| tablet | 640 px | Menu button | Two columns where it helps (cards, photos). |
| desktop | 1024 px | Top bar with all links | Content max 1200 px wide, centered. |
| wide | 1440 px | Top bar | Same as desktop, more side space. |

Design for the phone first, then add layout for wider screens.

## Rules that apply everywhere
1. **Every page reachable in two taps** from the home page, on every screen size. Every link in the menu must open a real page (no dead links like the current `/approach`).
2. **Touch targets at least 44 × 44 px** (buttons, links in menus, form fields).
3. **Text at least 16 px on phones** (prevents iPhone zoom on form fields), 18 px body on desktop.
4. **No sideways scrolling** on any page at 320 px wide.
5. **Forms**: one column on phones, the right keyboard for each field (`type="email"`, `type="tel"`), labels above fields.
6. **Tables become stacked cards** below 640 px (for example program schedules and workout sets).
7. **Sticky call to action** on phones for pricing and program pages ("Get started" bar at the bottom).

## Media
- **Hero video** plays automatically only from tablet width up, and never when the visitor has *reduce motion* or *data saver* on. Phones get the poster image. Every video needs a poster image.
- **Images**: serve at most 828 px wide to phones, 1280 px to tablets, 1920 px to desktops; prefer AVIF or WebP.
- **Exercise demo videos** load only when tapped, never automatically.

## App screens ↔ web pages
A share link from the app opens the matching web page, and a web link opened on a phone with the app installed opens the matching screen.

| App screen | Web page | Sign-in needed |
|---|---|---|
| Home | `/` | No |
| About | `/about` | No |
| Approach | `/approach` | No |
| TrainingSystem | `/training-system` | No |
| Partnerships | `/partnerships` | No |
| Pricing | `/pricing` | No |
| Contact | `/contact` | No |
| SignIn | `/login` | No |
| Account | `/account` | Yes |
| MyPrograms | `/programs` | Yes |
| Program | `/programs/<slug>` | Yes |
| ExerciseLibrary | `/exercises` | Yes |
| Exercise | `/exercises/<slug>` | Yes |

Pages that need sign-in send signed-out visitors to `/login` and back afterwards.

## Same rules on both
The phone app and the website use the **same back end** and the **same access rules** (Supabase Row Level Security). Neither one decides on its own who can see a program: the database does. Payments go through Stripe Checkout on the website. Check the app stores' payment rules before adding purchases inside a phone app.
