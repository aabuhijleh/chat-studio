import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { defineConfig } from "blume";

import { ADDRESS } from "../../site.config";

const DOCS = resolve(import.meta.dirname, "../../docs/user");

/** The sidebar is the “Documentation index” of the README, so the two never differ. */
function sidebar() {
  const [, index = ""] = readFileSync(join(DOCS, "README.md"), "utf8").split(
    "## Documentation index",
  );
  return [
    "/",
    ...index
      .split("\n### ")
      .slice(1)
      .map((group) => ({
        label: group.split("\n")[0]!.trim(),
        items: [...group.matchAll(/\]\(\.\/([a-z-]+)\.md\)/g)].map(
          ([, page]) => `/${page}`,
        ),
      })),
  ];
}

export default defineConfig({
  title: "Chat Studio Docs",
  description:
    "How to install and use Chat Studio, the app that makes videos of your app from a chat.",
  logo: { image: "/logo.svg", text: "Chat Studio", href: ADDRESS },
  content: { root: DOCS },
  navigation: { sidebar: sidebar(), repo: false },
  theme: { accent: "#2563eb", radius: "md" },
  footer: {
    copyright: "Chat Studio runs on your computer.",
    links: [{ label: "Home", href: ADDRESS }],
  },
  ai: { openInChat: false },
  feedback: false,
  seo: { robots: false },
  deployment: { site: ADDRESS, base: "/docs" },
});
