import { readFileSync } from "node:fs";

/** WSL is Linux with a Windows desktop around it, so windows and dialogs go through Windows there. */
export type Host = "mac" | "linux" | "wsl";

export function hostOf(platform: string, version: () => string): Host {
  if (platform === "darwin") return "mac";
  try {
    return /microsoft/i.test(version()) ? "wsl" : "linux";
  } catch {
    return "linux";
  }
}

export const HOST = hostOf(process.platform, () =>
  readFileSync("/proc/version", "utf8"),
);
