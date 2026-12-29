import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { hostOf } from "../src/os/host";
import { linux } from "../src/os/linux";
import { macLogin, systemdLogin } from "../src/os/login";
import { find, helpFor, type Program } from "../src/os/resolver";
import { wsl } from "../src/os/wsl";
import { scratch } from "./kit";

let folder: ReturnType<typeof scratch>;
const before = { ...process.env };
beforeEach(() => {
  folder = scratch("system");
  process.env.CHAT_STUDIO_HOME = join(folder.path, "home");
});
afterEach(async () => {
  for (const name of Object.keys(process.env))
    if (!(name in before)) delete process.env[name];
  Object.assign(process.env, before);
  await folder[Symbol.asyncDispose]();
});

const variable = (program: Program) =>
  `CHAT_STUDIO_${program.toUpperCase().replaceAll(/\W/g, "_")}`;
/** Puts a program in place that writes down what it was given, says something and ends. */
async function fake(program: Program, says = "", code = 0) {
  const file = join(folder.path, program);
  await writeFile(
    file,
    `#!/bin/sh
for each in "$@"; do printf '%s\\n' "$each"; done > "${file}.args"
printf '%s|%s' "$CHAT_STUDIO_TEXT" "$WSLENV" > "${file}.env"
cat > "${file}.in"
printf '%s' '${says}'
exit ${code}
`,
  );
  await chmod(file, 0o700);
  process.env[variable(program)] = file;
  const read = (what: string) => Bun.file(`${file}.${what}`).text();
  return {
    args: async () => (await read("args")).split("\n").slice(0, -1),
    env: () => read("env"),
    input: () => read("in"),
  };
}
const none = (program: Program) => {
  process.env[variable(program)] = "/nowhere";
};

test("WSL is told from other Linux by its kernel", () => {
  expect(hostOf("darwin", () => "")).toBe("mac");
  expect(hostOf("linux", () => "Linux version 6.8.0-117-generic")).toBe(
    "linux",
  );
  expect(
    hostOf("linux", () => "Linux version 6.6.87-microsoft-standard-WSL2"),
  ).toBe("wsl");
  expect(
    hostOf("linux", () => {
      throw new Error("not there");
    }),
  ).toBe("linux");
});

test("help says what works on each system", () => {
  expect(helpFor("chrome", "mac")).toContain("brew install");
  for (const host of ["linux", "wsl"] as const) {
    expect(helpFor("chrome", host)).toContain("google.com/chrome");
    expect(helpFor("chrome", host)).not.toContain("brew");
  }
  expect(helpFor("chrome", "wsl")).toContain("inside WSL");
  expect(helpFor("codex")).toContain("chatgpt.com/codex/install.sh");
});

test("an explicit choice of program wins, and a wrong one is not replaced by another", async () => {
  await fake("git");
  expect(find("git")).toBe(join(folder.path, "git"));
  none("git");
  expect(find("git")).toBeNull();
});

const NASTY = `$(touch x); "'; Remove-Item C:\\ #&|é`;

test("WSL: a web address goes to Windows as text, never as code", async () => {
  const powershell = await fake("powershell.exe");
  const url = "http://127.0.0.1:4310/chat/1?a=$(calc)&b='x";
  process.env.WSLENV = "OTHER/p";
  await wsl.openUrl(url);
  expect(await powershell.args()).toEqual([
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "Start-Process $env:CHAT_STUDIO_TEXT",
  ]);
  expect(await powershell.env()).toBe(`${url}|OTHER/p:CHAT_STUDIO_TEXT/w`);
  await expect(wsl.openUrl("C:\\Windows\\calc.exe")).rejects.toThrow(
    "not a web address",
  );
});

test("WSL: the folder that Windows names comes back as a Linux path", async () => {
  const powershell = await fake("powershell.exe", "D:\\My Videos");
  const wslpath = await fake("wslpath", "/mnt/d/My Videos");
  delete process.env.WSLENV;
  expect(await wsl.chooseFolder(NASTY)).toBe("/mnt/d/My Videos");
  expect((await powershell.args()).join(" ")).not.toContain("touch");
  expect(await powershell.env()).toBe(`${NASTY}|CHAT_STUDIO_TEXT/w`);
  expect(await wslpath.args()).toEqual(["-u", "D:\\My Videos"]);

  await fake("powershell.exe", "");
  expect(await wsl.chooseFolder("Choose")).toBeNull();
  await fake("powershell.exe", "", 1);
  await expect(wsl.chooseFolder("Choose")).rejects.toThrow("Type the path");
});

test("WSL: the file manager shows the video's folder, and its exit code of 1 is no problem", async () => {
  const video = join(folder.path, "video.mp4");
  await writeFile(video, "");
  const explorer = await fake("explorer.exe", "", 1);
  const wslpath = await fake("wslpath", "\\\\wsl.localhost\\Ubuntu\\videos");
  await wsl.reveal(video);
  expect(await wslpath.args()).toEqual(["-w", folder.path]);
  expect(await explorer.args()).toEqual(["\\\\wsl.localhost\\Ubuntu\\videos"]);
  // A program that WSL may not start.
  await writeFile(process.env[variable("explorer.exe")]!, "MZ");
  await expect(wsl.reveal(video)).rejects.toThrow("could not be opened");
});

test("Linux: a folder opens, a video shows its folder, and a failure is told", async () => {
  const video = join(folder.path, "video.mp4");
  await writeFile(video, "");
  const open = await fake("xdg-open");
  await linux.reveal(video);
  expect(await open.args()).toEqual([folder.path]);
  await linux.reveal(folder.path);
  expect(await open.args()).toEqual([folder.path]);
  await linux.openUrl("http://127.0.0.1:4310/?a=1&b=2");
  expect(await open.args()).toEqual(["http://127.0.0.1:4310/?a=1&b=2"]);
  await expect(linux.reveal(join(folder.path, "gone"))).rejects.toThrow(
    "is gone",
  );
  await fake("xdg-open", "", 3);
  await expect(linux.reveal(video)).rejects.toThrow("could not be opened");
});

test("Linux: zenity or kdialog asks for a folder, and without them you type the path", async () => {
  process.env.DISPLAY = ":0";
  const zenity = await fake("zenity", "/home/me/My Videos\n");
  expect(await linux.chooseFolder(NASTY)).toBe("/home/me/My Videos");
  expect(await zenity.args()).toEqual([
    "--file-selection",
    "--directory",
    `--title=${NASTY}`,
  ]);
  await fake("zenity", "", 1);
  expect(await linux.chooseFolder("Choose")).toBeNull();

  none("zenity");
  const kdialog = await fake("kdialog", "/home/me/Videos\n");
  expect(await linux.chooseFolder("Choose")).toBe("/home/me/Videos");
  expect(await kdialog.args()).toEqual([
    "--title",
    "Choose",
    "--getexistingdirectory",
  ]);

  none("kdialog");
  await expect(linux.chooseFolder("Choose")).rejects.toThrow("Type the path");
  await fake("zenity", "/x");
  none("systemctl");
  delete process.env.DISPLAY;
  delete process.env.WAYLAND_DISPLAY;
  await expect(linux.chooseFolder("Choose")).rejects.toThrow("Type the path");
});

const KEY = "sk-or-v1-0123456789abcdef";
const keyFile = () => join(folder.path, "home/keys/openrouter");

test("Linux: a key goes to the keyring through stdin and leaves no file", async () => {
  const tool = await fake("secret-tool");
  await mkdir(join(folder.path, "home/keys"), { recursive: true });
  await writeFile(keyFile(), "an older key");
  await linux.writeSecret("openrouter", KEY);
  expect(await tool.args()).toEqual([
    "store",
    "--label=Chat Studio",
    "service",
    "Chat Studio",
    "account",
    "openrouter",
  ]);
  expect(await tool.input()).toBe(KEY);
  expect(await Bun.file(keyFile()).exists()).toBe(false);

  await fake("secret-tool", KEY);
  expect(await linux.readSecret("openrouter")).toBe(KEY);
  // A keyring that is locked keeps its key, and that must not look like success.
  const locked = process.env[variable("secret-tool")]!;
  await writeFile(
    locked,
    `#!/bin/sh\n[ "$1" = lookup ] && printf '%s' ${KEY} && exit 0\nexit 1\n`,
  );
  await expect(linux.writeSecret("openrouter", null)).rejects.toThrow(
    "did not remove",
  );
});

for (const [when, prepare] of [
  ["there is no keyring", () => none("secret-tool")],
  ["the keyring does not work", () => fake("secret-tool", "", 1)],
] as const)
  test(`Linux: when ${when}, the key is in a file for you only`, async () => {
    await prepare();
    expect(await linux.readSecret("openrouter")).toBeNull();
    await linux.writeSecret("openrouter", KEY);
    expect(await linux.readSecret("openrouter")).toBe(KEY);
    expect((await stat(keyFile())).mode & 0o777).toBe(0o600);
    expect((await stat(join(keyFile(), ".."))).mode & 0o777).toBe(0o700);
    await expect(linux.writeSecret("openrouter", "a b\n")).rejects.toThrow(
      "does not look like a key",
    );
    await linux.writeSecret("openrouter", null);
    expect(await linux.readSecret("openrouter")).toBeNull();
    await rm(join(folder.path, "home"), { recursive: true });
  });

const LAUNCHER = `/opt/a "b" & $c%d/bin/chat-studio`;

test("macOS: start at login is one file, and off removes it", async () => {
  const file = join(folder.path, "agents/login.plist");
  const login = macLogin({ file, launcher: LAUNCHER });
  expect(await login.status()).toEqual({ on: false, problem: null });
  await login.set(true);
  const text = await Bun.file(file).text();
  expect(text).toContain("/opt/a &quot;b&quot; &amp; $c%d/bin/chat-studio");
  expect(text).toContain(`<string>${join(folder.path, "home")}</string>`);
  if (process.platform === "darwin") {
    const { stdout } =
      await Bun.$`/usr/bin/plutil -extract ProgramArguments json -o - ${file}`.quiet();
    expect(JSON.parse(stdout.toString())).toEqual([LAUNCHER, "--server"]);
  }
  // A file that starts another installation does not start this one.
  expect(
    await macLogin({ file, launcher: "/other/chat-studio" }).status(),
  ).toEqual({ on: false, problem: null });
  await login.set(false);
  expect(await Bun.file(file).exists()).toBe(false);
});

test("Linux: start at login is a service of the person, and nothing starts now", async () => {
  const file = join(folder.path, "units/chat-studio.service");
  const login = systemdLogin("linux", { file, launcher: LAUNCHER });
  const tool = await fake("systemctl", "enabled");
  expect(await login.status()).toEqual({ on: false, problem: null });
  await login.set(true);
  expect(await tool.args()).toEqual([
    "--user",
    "enable",
    "chat-studio.service",
  ]);
  expect(await Bun.file(file).text()).toContain(
    String.raw`ExecStart="/opt/a \"b\" & $$c%%d/bin/chat-studio" --server`,
  );
  await fake("systemctl", "enabled");
  expect(await login.status()).toEqual({ on: true, problem: null });
  // Turned off with systemctl, and not here.
  await fake("systemctl", "disabled");
  expect(await login.status()).toEqual({ on: false, problem: null });
  await login.set(false);
  expect(await Bun.file(file).exists()).toBe(false);
});

test("Start at login says why it cannot be on, and leaves no file", async () => {
  const file = join(folder.path, "units/chat-studio.service");
  none("systemctl");
  const login = systemdLogin("wsl", { file, launcher: LAUNCHER });
  expect((await login.status()).problem).toContain("/etc/wsl.conf");
  await expect(login.set(true)).rejects.toThrow("systemd=true");
  for (const source of [
    macLogin({ file, launcher: null }),
    systemdLogin("linux", { file, launcher: null }),
  ]) {
    expect((await source.status()).problem).toContain("installed app");
    await expect(source.set(true)).rejects.toThrow("installed app");
  }
  expect(await Bun.file(file).exists()).toBe(false);
});

test("Linux: a server from before the desktop asks systemd for the screen", async () => {
  delete process.env.DISPLAY;
  delete process.env.WAYLAND_DISPLAY;
  await fake("systemctl", "HOME=/x\nWAYLAND_DISPLAY=wayland-0");
  await fake("zenity", "/home/me/Videos");
  expect(await linux.chooseFolder("Choose")).toBe("/home/me/Videos");
  expect(Bun.env).toMatchObject({ WAYLAND_DISPLAY: "wayland-0" });
});
