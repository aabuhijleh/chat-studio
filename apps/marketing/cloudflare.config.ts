import { defineConfig } from "cf/config";

/** Only files, so no code runs on a visit. `bun run deploy` sends the built site in dist. */
export default defineConfig({
  worker: {
    name: "chat-studio",
    compatibilityDate: "2026-12-17",
    assets: {
      htmlHandling: "drop-trailing-slash",
      notFoundHandling: "404-page",
    },
    domains: ["chat-studio.aabuhijleh.com"],
    workersDev: false,
    previewUrls: false,
  },
});
