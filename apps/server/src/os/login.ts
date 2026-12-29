import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { Refusal } from "../refusal";
import type { Host } from "./host";
import { find, fullPath, LAUNCHER } from "./resolver";
import { run } from "./run";

/** Starts the server when the person signs in to the computer. The system keeps the answer, so there is no setting of our own. */
export interface AtLogin {
  status(): Promise<{
    on: boolean;
    /** Why it cannot be on, and what to do about it. */
    problem: string | null;
  }>;
  set(on: boolean): Promise<void>;
}

interface Where {
  /** The file that the system reads at login. */
  file?: string;
  /** Null when Chat Studio runs from its source code: a worktree can be gone at the next login. */
  launcher?: string | null;
}

const ONLY_INSTALLED =
  "This works in the installed app, and not from the source code.";

/** What a login does not set, but our programs need. A login has almost no PATH. */
const variables = () =>
  Object.entries({
    PATH: fullPath(),
    CHAT_STUDIO_HOME: process.env.CHAT_STUDIO_HOME,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
  }).filter((each): each is [string, string] => Boolean(each[1]));

/** The file is there and starts this installation, not one that was removed. */
const starts = async (file: string, launcher: string) =>
  existsSync(file) && (await Bun.file(file).text()).includes(launcher);

const save = async (file: string, text: string) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
};

const LABEL = "com.aabuhijleh.chat-studio";
const BLOCKED =
  "macOS does not allow it. Turn on Chat Studio in System Settings, under General, Login Items & Extensions.";

/** macOS reads the file at each login. Writing it starts nothing now, and removing it stops nothing. */
export function macLogin({
  file = join(homedir(), "Library/LaunchAgents", `${LABEL}.plist`),
  launcher = LAUNCHER,
}: Where = {}): AtLogin {
  const text = (value: string) => `<string>${Bun.escapeHTML(value)}</string>`;
  /** The person can also turn it off in System Settings, and only this call knows. */
  const blocked = async () => {
    const { out } = await run(
      [
        "/usr/bin/osascript",
        "-l",
        "JavaScript",
        "-e",
        "function run(argv) { ObjC.import('ServiceManagement'); return $.SMAppService.statusForLegacyURL($.NSURL.fileURLWithPath(argv[0])); }",
        file,
      ],
      { timeout: 5000 },
    );
    return out === "2";
  };
  const status = async () => {
    if (!launcher) return { on: false, problem: ONLY_INSTALLED };
    if (!(await starts(file, text(launcher))))
      return { on: false, problem: null };
    return (await blocked())
      ? { on: false, problem: BLOCKED }
      : { on: true, problem: null };
  };
  return {
    status,
    async set(on) {
      if (!on) return rm(file, { force: true });
      if (!launcher) throw new Refusal(ONLY_INSTALLED);
      await save(
        file,
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  ${text(LABEL)}
  <key>ProgramArguments</key>
  <array>
    ${text(launcher)}
    ${text("--server")}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${variables()
  .map(([name, value]) => `    <key>${name}</key>\n    ${text(value)}`)
  .join("\n")}
  </dict>
  <key>WorkingDirectory</key>
  ${text(homedir())}
  <key>RunAtLoad</key>
  <true/>
  <!-- Without this, macOS slows down the recording. -->
  <key>ProcessType</key>
  ${text("Interactive")}
</dict>
</plist>
`,
      );
      const { problem } = await status();
      if (problem) throw new Refusal(problem);
    },
  };
}

const UNIT = "chat-studio.service";
const NO_SYSTEMD: Record<"linux" | "wsl", string> = {
  linux: "This needs systemd, and it does not run here.",
  wsl: "This needs systemd. In WSL, add the lines “[boot]” and “systemd=true” to /etc/wsl.conf. Then run “wsl --shutdown” in Windows, and open WSL again.",
};

/** A service of the person, not of the whole system, so it needs no root. */
export function systemdLogin(
  host: Exclude<Host, "mac">,
  {
    file = join(
      process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
      "systemd/user",
      UNIT,
    ),
    launcher = LAUNCHER,
  }: Where = {},
): AtLogin {
  const systemctl = async (...args: string[]) => {
    const program = find("systemctl");
    return program
      ? run([program, "--user", ...args], { timeout: 10_000 })
      : { out: "", problem: "", code: 127 };
  };
  const quoted = (value: string) =>
    `"${value.replaceAll(/["\\]/g, String.raw`\$&`).replaceAll("%", "%%")}"`;
  const command = () => quoted(launcher ?? "").replaceAll("$", "$$$$");
  const problem = async () => {
    if (!launcher) return ONLY_INSTALLED;
    return (await systemctl("show-environment")).code === 0
      ? null
      : NO_SYSTEMD[host];
  };
  return {
    async status() {
      const why = await problem();
      return {
        on:
          !why &&
          (await starts(file, command())) &&
          (await systemctl("is-enabled", UNIT)).out === "enabled",
        problem: why,
      };
    },
    async set(on) {
      if (!on) {
        if (!existsSync(file)) return;
        await systemctl("disable", UNIT);
        await rm(file, { force: true });
        await systemctl("daemon-reload");
        return;
      }
      const why = await problem();
      if (why) throw new Refusal(why);
      await save(
        file,
        `[Unit]
Description=Chat Studio

[Service]
ExecStart=${command()} --server
${variables()
  .map(([name, value]) => `Environment=${quoted(`${name}=${value}`)}`)
  .join("\n")}
# The server closes its own browsers and agents. systemd ends only what is left.
KillMode=mixed
TimeoutStopSec=20

[Install]
WantedBy=default.target
`,
      );
      await systemctl("daemon-reload");
      const { code, problem: words } = await systemctl("enable", UNIT);
      if (code !== 0) {
        await rm(file, { force: true });
        throw new Refusal(`systemd did not accept it. ${words}`.trim());
      }
    },
  };
}
