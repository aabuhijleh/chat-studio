/**
 * Builds the npm package into out/package, and packs it as out/chat-studio-<version>.tgz.
 *
 *   dist/      The server and the command, with everything they use except EXTERNAL
 *   page/      The web app
 *   bin/       A small script that finds Bun
 *   skills/    The skill that the agent reads
 *
 * To try an update, give it another version: bun run package 0.0.1
 */
import { chmod, cp, mkdir, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import { bundlePage } from "../apps/server/src/page";
import app from "../package.json" with { type: "json" };

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "out");
const TARGET = join(OUT, "package");
const VERSION = process.argv[2] ?? app.version;
const BUN = app.packageManager.replace("bun@", "");
/**
 * Installed next to the package. The Agent SDK must never be here: npm would then also download its own copy
 * of Claude Code, about 340 MB that nobody uses.
 */
const EXTERNAL = ["playwright-core"] as const;
const NOTICES = "THIRD_PARTY_NOTICES.md";

await rm(OUT, { recursive: true, force: true });
await mkdir(join(TARGET, "bin"), { recursive: true });

/**
 * The page that draws videos, as one piece of text inside the server. Bun looks for the files of an
 * imported page in the folder where the server was started, and that is never the folder of the package.
 */
async function filmPage(): Promise<string> {
  const film = join(ROOT, "packages/film/src");
  const { outputs } = await Bun.build({
    entrypoints: [join(film, "page.tsx")],
    target: "browser",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const script = (await outputs[0]!.text()).replaceAll(
    "</script",
    "<\\/script",
  );
  const tag = '<script type="module" src="./page.tsx"></script>';
  const source = await Bun.file(join(film, "page.html")).text();
  if (!source.includes(tag))
    throw new Error("The film page no longer loads page.tsx this way.");
  return source.replace(tag, () => `<script type="module">${script}</script>`);
}

const film = await filmPage();
const withFilmPage: Bun.BunPlugin = {
  name: "film-page",
  setup(build) {
    build.onResolve({ filter: /^@chat-studio\/film\/page$/ }, ({ path }) => ({
      path,
      namespace: "film-page",
    }));
    build.onLoad({ filter: /.*/, namespace: "film-page" }, () => ({
      loader: "js",
      contents: `export default new Response(${JSON.stringify(film)}, { headers: { "content-type": "text/html; charset=utf-8" } });`,
    }));
  },
};

const entry = (name: string) => join(ROOT, `${name}.entry.ts`);
const [code, page] = await Promise.all([
  Bun.build({
    // Entries that exist only here, so that every file lands directly in dist.
    entrypoints: [entry("cli"), entry("server")],
    files: {
      [entry("cli")]: `import "./apps/cli/src/main.ts";`,
      [entry("server")]: `import "./apps/server/src/main.ts";`,
    },
    outdir: join(TARGET, "dist"),
    target: "bun",
    plugins: [withFilmPage],
    splitting: true,
    minify: { whitespace: true, syntax: true },
    metafile: true,
    // The page of “bun run dev”, and the plugin that builds it, are only for a checkout.
    external: [...EXTERNAL, "@chat-studio/web/page", "bun-plugin-tailwind"],
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env.CHAT_STUDIO_PACKAGED": '"true"',
      "process.env.CHAT_STUDIO_VERSION": JSON.stringify(VERSION),
    },
    naming: { entry: "[name].[ext]", chunk: "chunk-[hash].[ext]" },
  }),
  bundlePage(join(TARGET, "page")),
  cp(join(ROOT, "skills"), join(TARGET, "skills"), { recursive: true }),
  cp(join(ROOT, "LICENSE"), join(TARGET, "LICENSE")),
  cp(join(ROOT, "README.md"), join(TARGET, "README.md")),
]);
for (const name of ["cli", "server"])
  await Bun.$`mv ${join(TARGET, "dist", `${name}.entry.js`)} ${join(TARGET, "dist", `${name}.js`)}`;

const launcher = join(TARGET, "bin/chat-studio");
await Bun.write(
  launcher,
  (await Bun.file(join(import.meta.dir, "launcher.sh")).text()).replaceAll(
    "__BUN__",
    BUN,
  ),
);
await chmod(launcher, 0o755);

await Bun.write(
  join(TARGET, "package.json"),
  `${JSON.stringify(
    {
      name: app.name,
      version: VERSION,
      description: app.description,
      keywords: app.keywords,
      // MIT covers our own code, and not everything in the package.
      license: `SEE LICENSE IN ${NOTICES}`,
      homepage: app.homepage,
      repository: app.repository,
      bugs: app.bugs,
      type: "module",
      bin: { "chat-studio": "bin/chat-studio" },
      files: ["bin", "dist", "page", "skills", NOTICES],
      os: ["darwin", "linux"],
      engines: { bun: `>=${BUN}` },
      dependencies: Object.fromEntries(
        await Promise.all(EXTERNAL.map(installed)),
      ),
    },
    null,
    2,
  )}\n`,
);
await Bun.write(
  join(TARGET, NOTICES),
  await notices([...Object.keys(code.metafile!.inputs), ...page]),
);

await Bun.$`bun pm pack --destination ${OUT} --quiet`.cwd(TARGET);

/** The exact version that is tested here, so nobody gets one that is not. */
async function installed(name: string): Promise<[string, string]> {
  const file = Bun.resolveSync(
    `${name}/package.json`,
    join(ROOT, "apps/server"),
  );
  return [name, ((await Bun.file(file).json()) as { version: string }).version];
}

/** The license of every library whose code is in the package. Most of them ask for this. */
async function notices(files: string[]): Promise<string> {
  const folders = new Set(
    files.flatMap(
      (file) =>
        /^(.*node_modules\/(?:@[^/]+\/)?[^/@.][^/]*)\//.exec(
          resolve(file),
        )?.[1] ?? [],
    ),
  );
  const parts = new Map<string, string>();
  for (const folder of folders) {
    const { name, version, license } = (await Bun.file(
      join(folder, "package.json"),
    ).json()) as { name: string; version: string; license?: string };
    const file = (await readdir(folder)).find((each) =>
      /^(licen[sc]e|copying)/i.test(each),
    );
    const text = file
      ? (await Bun.file(join(folder, file)).text()).trim()
      : `License: ${license ?? "unknown"}`;
    parts.set(`${name} ${version}`, text);
  }
  const ui = join(ROOT, "apps/web/src/components/ui");
  parts.set(
    "Interface components from T3 Code",
    (await Bun.file(join(ui, "LICENSE.t3code")).text()).trim(),
  );
  return [
    "# Third-party notices",
    "",
    "The MIT license in LICENSE covers the code of Chat Studio only. This package also contains code from the projects below, and each one keeps its own license. The MIT license does not cover the Claude Agent SDK.",
    ...[...parts]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .flatMap(([title, text]) => [
        "",
        `## ${title}`,
        "",
        "```text",
        text,
        "```",
      ]),
    "",
  ].join("\n");
}
