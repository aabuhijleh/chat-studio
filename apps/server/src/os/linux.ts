import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { homeFolder } from "../instance/instance";
import { Refusal } from "../refusal";
import { systemdLogin } from "./login";
import { find, need } from "./resolver";
import { launch, run } from "./run";
import { checkKey, SERVICE, type SystemShape } from "./shape";

/** The file manager opens a folder, but it would play a video. */
export async function folderOf(path: string) {
  const info = await stat(path).catch(() => null);
  if (!info) throw new Refusal(`${path} is gone.`, "missing");
  return info.isDirectory() ? path : dirname(path);
}

/** A server that started at login is older than the desktop, so it asks systemd which screen there is now. */
async function useScreen(): Promise<boolean> {
  const names = ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY"];
  const has = () => Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  const tool = find("systemctl");
  if (has() || !tool) return has();
  const { out } = await run([tool, "--user", "show-environment"], {
    timeout: 5000,
  });
  for (const line of out.split("\n")) {
    const [name = "", ...value] = line.split("=");
    if (names.includes(name)) process.env[name] = value.join("=");
  }
  return has();
}

const open = async (what: string) => {
  await useScreen();
  if ((await launch([need("xdg-open"), what])) !== 0)
    throw new Refusal(`${what} could not be opened.`, "failed");
};

/** The keyring of the desktop. It can ask for its password, and nobody may be there to answer. */
const keyring = async (action: string[], name: string, input?: string) => {
  const tool = find("secret-tool");
  if (!tool) return null;
  const { out, code } = await run(
    [tool, ...action, "service", SERVICE, "account", name],
    { input, timeout: 30_000 },
  );
  return code === 0 ? out : null;
};

/** Holds a key when there is no keyring. Its folder and the file are for this person only. */
const keyFile = (name: string) => join(homeFolder(), "keys", name);

export const linux: SystemShape = {
  login: systemdLogin("linux"),
  reveal: async (path) => open(await folderOf(path)),
  openUrl: open,
  async chooseFolder(prompt) {
    // Without a screen, a dialog fails in the same way as one that was closed.
    const screen = await useScreen();
    const [zenity, kdialog] = [find("zenity"), find("kdialog")];
    if (!screen || !(zenity || kdialog))
      throw new Refusal(
        "This system has no folder dialog. Type the path of the folder.",
        "missing",
      );
    const { out, code } = await run(
      zenity
        ? [zenity, "--file-selection", "--directory", `--title=${prompt}`]
        : [kdialog!, "--title", prompt, "--getexistingdirectory"],
    );
    return code === 0 && out ? out : null;
  },
  async notify(title, text) {
    const tool = find("notify-send");
    if (tool)
      await run([tool, `--app-name=${SERVICE}`, "--", title, text], {
        timeout: 5000,
      });
  },
  // The file first: it is there only when the keyring did not take the newest key.
  async readSecret(name) {
    const file = Bun.file(keyFile(name));
    if (await file.exists()) return (await file.text()) || null;
    return (await keyring(["lookup"], name)) || null;
  },
  async writeSecret(name, value) {
    const file = keyFile(name);
    if (value === null) {
      await rm(file, { force: true });
      if (
        (await keyring(["clear"], name)) === null &&
        (await keyring(["lookup"], name))
      )
        throw new Refusal(
          "The keyring did not remove the key. Unlock it and try again.",
          "failed",
        );
      return;
    }
    checkKey(value);
    const label = `--label=${SERVICE}`;
    if ((await keyring(["store", label], name, value)) !== null)
      return rm(file, { force: true });
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(`${file}.new`, value, { mode: 0o600 });
    await rename(`${file}.new`, file);
  },
};
