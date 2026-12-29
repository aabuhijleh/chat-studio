import { Refusal } from "../refusal";
import type { AtLogin } from "./login";

/** What the operating system does for us. A desktop app can put its own in place of this one. */
export interface SystemShape {
  /** Shows a file or folder in the file manager. */
  reveal(path: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  /** Null when the person closes the dialog. */
  chooseFolder(prompt: string): Promise<string | null>;
  notify(title: string, text: string): Promise<void>;
  readSecret(name: string): Promise<string | null>;
  writeSecret(name: string, value: string | null): Promise<void>;
  login: AtLogin;
}

/** The name that our keys have in the system's key store. */
export const SERVICE = "Chat Studio";

export const checkKey = (value: string) => {
  if (!/^[\w.:/+=-]{8,400}$/.test(value))
    throw new Refusal(
      "That does not look like a key. Check it and paste it again.",
      "invalid",
    );
};
