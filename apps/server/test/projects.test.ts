import { expect, test } from "bun:test";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";

import {
  checkPlace,
  findProject,
  placeIn,
  placeOf,
  within,
} from "../src/projects";
import { scratch } from "./kit";

test("a chat's worktree: chosen by path, checked before use, and found again when it moved", async () => {
  await using folder = scratch("trees");
  const root = (await Bun.$`realpath ${folder.path}`.text()).trim();
  const main = join(root, "app");
  await mkdir(join(main, "src"), { recursive: true });
  const git = (...args: string[]) =>
    Bun.$`git -c user.name=t -c user.email=t@example.com -C ${main} ${args}`.quiet();
  await git("init", "-q", "-b", "main");
  await Bun.write(join(main, "src/a.ts"), "1");
  await git("add", "-A");
  await git("commit", "-qm", "one");
  await git("worktree", "add", "-q", "-b", "feat/dark", join(root, "app-dark"));
  await git("worktree", "add", "-q", "--detach", join(root, "app-old"));

  expect(await placeOf(join(main, "src/a.ts"))).toMatchObject({
    project: main,
    worktree: main,
    branch: "main",
    main: true,
  });
  expect(await placeOf(join(root, "app-dark/src"))).toMatchObject({
    project: main,
    worktree: join(root, "app-dark"),
    branch: "feat/dark",
    main: false,
  });
  expect(await placeOf(join(root, "app-old"))).toMatchObject({
    project: main,
    branch: null,
    main: false,
  });
  expect(
    await placeIn([join(root, "nothing"), join(root, "app-dark")]),
  ).toMatchObject({
    branch: "feat/dark",
  });
  expect((await findProject(main))!.worktrees).toHaveLength(3);

  const dark = (await placeOf(join(root, "app-dark")))!;
  expect(await checkPlace(dark)).toEqual({ place: dark, problem: null });
  // Another branch in the same folder is still the same place.
  await Bun.$`git -C ${join(root, "app-dark")} switch -qc feat/darker`.quiet();
  expect(await checkPlace(dark)).toMatchObject({
    place: { branch: "feat/darker" },
    problem: null,
  });
  await Bun.$`git -C ${join(root, "app-dark")} switch -q feat/dark`.quiet();

  await git(
    "worktree",
    "move",
    join(root, "app-dark"),
    join(root, "elsewhere"),
  );
  expect((await checkPlace(dark)).problem).toContain(join(root, "elsewhere"));
  const moved = (await placeOf(join(root, "elsewhere")))!;
  await rm(join(root, "elsewhere"), { recursive: true });
  expect((await checkPlace(moved)).problem).toContain(
    "Choose another worktree of app",
  );
  expect(
    (await findProject(main))!.worktrees.find(
      ({ branch }) => branch === "feat/dark",
    )!.missing,
  ).toBe(true);
  await rename(main, join(root, "renamed"));
  expect((await checkPlace((await placeOf(root))!)).problem).toBeNull();
  expect(
    (await checkPlace({ ...dark, project: main, worktree: main })).problem,
  ).toContain("is gone");
});

test("a name can never lead out of a chat's folder", () => {
  expect(within("/a/chat", "work/x.html")).toBe("/a/chat/work/x.html");
  for (const bad of ["../other", "/etc/passwd", ".", "work/../../x"])
    expect(() => within("/a/chat", bad)).toThrow();
});
