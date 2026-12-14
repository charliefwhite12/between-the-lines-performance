/**
 * Mobile <-> web platform rules, served at GET /v1/config.
 *
 * One public, cacheable document that the website and any future phone app both
 * read, so the two always agree on:
 *   - routes: each app screen and the web page it matches (deep links / share links)
 *   - layout: breakpoints and touch-target sizes (mirrored in docs/MOBILE-WEB-RULES.md)
 *   - media: when to skip autoplay video and heavy images
 *   - minAppVersion: phones older than this are asked to update
 * Nothing secret goes here: it is served to anyone.
 */
import { type Env, json } from "./lib";

export const PLATFORM_RULES = {
  version: 1,
  minAppVersion: "1.0.0",
  routes: [
    // screen = app screen name, web = page path. ":slug" is filled from the item.
    { screen: "Home", web: "/", auth: false },
    { screen: "About", web: "/about", auth: false },
    { screen: "Approach", web: "/approach", auth: false },
    { screen: "TrainingSystem", web: "/training-system", auth: false },
    { screen: "Partnerships", web: "/partnerships", auth: false },
    { screen: "Pricing", web: "/pricing", auth: false },
    { screen: "Contact", web: "/contact", auth: false },
    { screen: "SignIn", web: "/login", auth: false },
    { screen: "Account", web: "/account", auth: true },
    { screen: "MyPrograms", web: "/programs", auth: true },
    { screen: "Program", web: "/programs/:slug", auth: true },
    { screen: "ExerciseLibrary", web: "/exercises", auth: true },
    { screen: "Exercise", web: "/exercises/:slug", auth: true },
  ],
  layout: {
    breakpoints: { phone: 0, tablet: 640, desktop: 1024, wide: 1440 },
    navigation: { phone: "menu-button", tablet: "menu-button", desktop: "top-bar", wide: "top-bar" },
    minTouchTargetPx: 44,
    maxContentWidthPx: 1200,
    baseFontPx: { phone: 16, desktop: 18 },
  },
  media: {
    heroVideo: { autoplayFrom: "tablet", respectReducedMotion: true, respectSaveData: true, posterRequired: true },
    images: { maxWidthPx: { phone: 828, tablet: 1280, desktop: 1920 }, formats: ["avif", "webp", "jpg"] },
  },
  features: {
    checkout: true,
    exerciseVideos: true,
  },
} as const;

export async function handleConfig(req: Request, env: Env): Promise<Response> {
  // Public and identical for everyone: let browsers and Cloudflare cache it for 5 minutes.
  return json(req, env, 200, PLATFORM_RULES, { "Cache-Control": "public, max-age=300" });
}
