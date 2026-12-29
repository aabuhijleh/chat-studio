import type { RecordedEdit, Take } from "@chat-studio/contracts";

/** When each picture of a window was taken, where it is in the footage file, and the page size it shows. */
export type FrameIndex = [
  at: number,
  offset: number,
  length: number,
  width: number,
  height: number,
][];

export interface FilmInput {
  edit: RecordedEdit;
  takes: Take[];
  /** By take, then window. */
  frames: Record<string, Record<string, FrameIndex>>;
}
