// Public settings only. Never put secret keys in this file.
export const CONFIG = {
  // Supabase project (public URL + publishable key are safe in the browser)
  supabaseUrl: "https://enlpcdiroggufbimkdxd.supabase.co",
  supabasePublishableKey: "sb_publishable_9fL2bov3-VOfbV2Wm5e5SA_EBW_8m8s",
  // Cloudflare Worker gateway: set after `npx wrangler deploy`
  gatewayUrl: "https://btl-gateway.YOUR-SUBDOMAIN.workers.dev",
  // Cloudflare Turnstile *site* key (Turnstile dashboard). This is Cloudflare's
  // always-pass test key until you add the real one.
  turnstileSiteKey: "1x00000000000000000000AA",
};
