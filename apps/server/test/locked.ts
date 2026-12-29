import { chmod, stat } from "node:fs/promises";
import { dirname } from "node:path";

/** Permissions do not stop root, so tests with a file that may not be read or deleted have nothing to show there. */
export const AS_ROOT = process.getuid?.() === 0;

/** Makes a file that can be read but not deleted. Returns what lets it go again. */
export async function lockFile(file: string): Promise<() => Promise<void>> {
  if (process.platform === "darwin") {
    await Bun.$`/usr/bin/chflags uchg ${file}`;
    return async () => void (await Bun.$`/usr/bin/chflags nouchg ${file}`);
  }
  // On Linux the folder decides whether a file in it can be deleted.
  const folder = dirname(file);
  const { mode } = await stat(folder);
  await chmod(folder, 0o500);
  return () => chmod(folder, mode);
}
