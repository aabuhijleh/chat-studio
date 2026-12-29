import sitemap from "@astrojs/sitemap";
import { defineConfig } from "astro/config";

import { ADDRESS } from "../../site.config";

export default defineConfig({
  site: ADDRESS,
  integrations: [sitemap()],
  // Small pages load faster with their styles inside.
  build: { inlineStylesheets: "always" },
  devToolbar: { enabled: false },
});
