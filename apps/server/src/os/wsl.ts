import { Refusal } from "../refusal";
import { folderOf, linux } from "./linux";
import { systemdLogin } from "./login";
import { find, need } from "./resolver";
import { launch, run } from "./run";
import type { SystemShape } from "./shape";

/** Runs one of our scripts in Windows. Its text goes along as a variable, so it can never become code. */
const powershell = (script: string, text: string) =>
  run(
    [
      need("powershell.exe"),
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      script,
    ],
    {
      env: {
        CHAT_STUDIO_TEXT: text,
        // The variables that WSL hands to a Windows program.
        WSLENV: [process.env.WSLENV, "CHAT_STUDIO_TEXT/w"]
          .filter(Boolean)
          .join(":"),
      },
    },
  );

/** The window without a size keeps the dialog in front of the browser. */
const CHOOSE = [
  "[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false",
  "Add-Type -AssemblyName System.Windows.Forms",
  "$front = New-Object Windows.Forms.Form -Property @{ TopMost = $true }",
  "$dialog = New-Object Windows.Forms.FolderBrowserDialog",
  "$dialog.Description = $env:CHAT_STUDIO_TEXT",
  "if ($dialog.ShowDialog($front) -eq 'OK') { [Console]::Out.Write($dialog.SelectedPath) }",
].join("; ");

const wslpath = async (to: "-u" | "-w", path: string) => {
  const { out, code } = await run([need("wslpath"), to, path]);
  if (code !== 0 || !out)
    throw new Refusal(`${path} was not found from here.`, "failed");
  return out;
};

/** Linux, with the browser, the file manager and the dialogs of Windows. */
export const wsl: SystemShape = {
  ...linux,
  login: systemdLogin("wsl"),
  async reveal(path) {
    const folder = await wslpath("-w", await folderOf(path));
    // It ends with 1 even when the folder is open. 127 means that it did not start.
    if ((await launch([need("explorer.exe"), folder])) === 127)
      throw new Refusal(`${path} could not be opened.`, "failed");
  },
  async openUrl(url) {
    // Windows would also start a program this way.
    if (!/^https?:\/\//.test(url))
      throw new Refusal(`${url} is not a web address.`, "invalid");
    const { code } = await powershell(
      "Start-Process $env:CHAT_STUDIO_TEXT",
      url,
    );
    if (code !== 0) throw new Refusal(`${url} could not be opened.`, "failed");
  },
  async chooseFolder(prompt) {
    if (!find("powershell.exe")) return linux.chooseFolder(prompt);
    const { out, code } = await powershell(CHOOSE, prompt);
    if (code !== 0)
      throw new Refusal(
        "Windows did not open its folder dialog. Type the path of the folder.",
        "failed",
      );
    return out ? wslpath("-u", out) : null;
  },
};
