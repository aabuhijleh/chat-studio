/**
 * The public address of the site, with the docs under /docs. Change it here, or set SITE_URL.
 * Links, share images, the sitemap and robots.txt all follow it.
 */
export const ADDRESS = (
  process.env.SITE_URL ?? "https://chat-studio.aabuhijleh.com"
).replace(/\/$/, "");
