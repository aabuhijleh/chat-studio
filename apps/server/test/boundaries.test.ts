import { expect, test } from "bun:test";
import { Glob } from "bun";

const root = `${import.meta.dir}/../../..`;
const sources = (
  await Array.fromAsync(
    new Glob("{apps,packages}/*/{src,test}/**/*.{ts,tsx}").scan({ cwd: root }),
  )
).filter((file) => !file.includes("node_modules"));
const read = async (test: (file: string) => boolean, pattern: RegExp) => {
  const found: string[] = [];
  for (const file of sources.filter(test))
    if (pattern.test(await Bun.file(`${root}/${file}`).text()))
      found.push(file);
  return found;
};
const inside = (provider: string) => (file: string) =>
  file.startsWith(`apps/server/src/agents/${provider}/`) ||
  file === `apps/server/test/${provider}.live.ts`;

test("only Claude's folder knows Claude's SDK, message format and tool names", async () => {
  const outside = (file: string) =>
    !inside("claude")(file) && !file.endsWith("boundaries.test.ts");
  expect(
    await read(
      outside,
      /@anthropic-ai|from "zod"|mcp__|parent_tool_use_id|claude-agent-sdk/,
    ),
  ).toEqual([]);
});

test("only Codex's folder knows Codex's messages", async () => {
  const outside = (file: string) =>
    !inside("codex")(file) && !file.endsWith("boundaries.test.ts");
  expect(
    await read(outside, /"(thread|turn)\/(start|resume|steer)"|app-server/),
  ).toEqual([]);
});

test("a provider's folder is imported by the registry and by nothing else", async () => {
  const importers = await read(
    (file) =>
      file.startsWith("apps/server/src/") && !/\/agents\/\w+\//.test(file),
    /from "[^"]*(agents\/\w+\/|\.\/(claude|codex)\/)/,
  );
  expect(importers).toEqual(["apps/server/src/agents/registry.ts"]);
});

test("only the resolver looks for programs", async () => {
  const outside = (file: string) =>
    file.startsWith("apps/server/src/") && !file.endsWith("os/resolver.ts");
  expect(await read(outside, /Bun\.which|spawn\(\s*\[\s*"(?!\/)/)).toEqual([]);
});
