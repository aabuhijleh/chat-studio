import { Refusal } from "../refusal";
import { macLogin } from "./login";
import { run } from "./run";
import { checkKey, SERVICE, type SystemShape } from "./shape";

/** Text for AppleScript, passed as an argument so it can never become code. */
const script = (body: string, ...values: string[]) =>
  run(["/usr/bin/osascript", "-e", `on run argv\n${body}\nend run`, ...values]);

export const mac: SystemShape = {
  login: macLogin(),
  async reveal(path) {
    const { code } = await run(["/usr/bin/open", "-R", path]);
    if (code !== 0) throw new Refusal(`${path} could not be opened.`, "failed");
  },
  async openUrl(url) {
    const { code } = await run(["/usr/bin/open", url]);
    if (code !== 0) throw new Refusal(`${url} could not be opened.`, "failed");
  },
  async chooseFolder(prompt) {
    const { out, code } = await script(
      "return POSIX path of (choose folder with prompt (item 1 of argv))",
      prompt,
    );
    return code === 0 && out ? out.replace(/\/$/, "") : null;
  },
  async notify(title, text) {
    await script(
      "display notification (item 2 of argv) with title (item 1 of argv)",
      title,
      text,
    );
  },
  async readSecret(name) {
    const { out, code } = await run([
      "/usr/bin/security",
      "find-generic-password",
      "-s",
      SERVICE,
      "-a",
      name,
      "-w",
    ]);
    return code === 0 && out ? out : null;
  },
  async writeSecret(name, value) {
    if (value === null) {
      await run([
        "/usr/bin/security",
        "delete-generic-password",
        "-s",
        SERVICE,
        "-a",
        name,
      ]);
      return;
    }
    checkKey(value);
    // Commands go in through stdin, so the key never shows up in the list of running programs.
    const { problem, code } = await run(["/usr/bin/security", "-i"], {
      input: `add-generic-password -U -s "${SERVICE}" -a "${name}" -w "${value}"\n`,
    });
    if (code !== 0 || problem)
      throw new Refusal(
        "The Keychain did not save the key. Unlock it and try again.",
        "failed",
      );
  },
};
