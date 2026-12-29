import {
  type Attachment,
  kindOf,
  MAX_BYTES,
  MAX_FILES,
} from "@chat-studio/contracts";

import { ApiError, SERVER } from "./api";

const PASTE_AS_FILE = 4000;

/** A file in the message box. It is shown at once, and `saved` when the server has it. */
export interface LocalFile {
  key: string;
  name: string;
  size: number;
  type: string;
  url: string;
  saved: Attachment | null;
}

/** What previews need, whether the file is still here or already sent. */
export interface Shown {
  key: string;
  name: string;
  size: number;
  kind: Attachment["kind"];
  url: string;
  excerpt?: string;
}
export const shownLocal = (file: LocalFile): Shown => ({
  key: file.key,
  name: file.name,
  size: file.size,
  kind: kindOf(file),
  url: file.url,
  ...(file.saved?.excerpt && { excerpt: file.saved.excerpt }),
});

export async function upload(file: File): Promise<Attachment> {
  const response = await fetch(`${SERVER}/api/upload`, {
    method: "POST",
    headers: {
      "x-file-name": encodeURIComponent(file.name),
      "content-type": file.type || "application/octet-stream",
    },
    body: file,
  }).catch(() => null);
  if (!response?.ok) {
    const problem = (await response?.json().catch(() => null)) as {
      message?: string;
    } | null;
    throw new ApiError({
      code: "failed",
      message: problem?.message ?? "Chat Studio does not answer.",
    });
  }
  return (await response.json()) as Attachment;
}

/** Splits what was picked into files to add and one plain reason for any left out. */
export function admit(
  files: File[],
  already: number,
): { files: File[]; refused?: string } {
  const small = files.filter((file) => file.size <= MAX_BYTES);
  const taken = small.slice(0, Math.max(0, MAX_FILES - already));
  if (small.length < files.length)
    return { files: taken, refused: "Files can be up to 200 MB." };
  if (taken.length < small.length)
    return { files: taken, refused: `A message can hold ${MAX_FILES} files.` };
  return { files: taken };
}

/** Files in a paste. A long text becomes a file, so it does not bury the message. */
export function filesFromPaste(
  data: DataTransfer,
  keepInline: boolean,
): File[] {
  const files = [...data.files];
  if (files.length > 0) {
    return files.map((file) =>
      file.name === "image.png"
        ? new File([file], "Pasted image.png", { type: file.type })
        : file,
    );
  }
  const text = data.getData("text/plain");
  return !keepInline && text.length > PASTE_AS_FILE
    ? [new File([text], "Pasted text.txt", { type: "text/plain" })]
    : [];
}
