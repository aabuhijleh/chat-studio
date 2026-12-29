import { tell } from "./connection";

type Draw = (picture: ImageBitmap, width: number, height: number) => void;

/** Who shows which window. A window can be on screen in more than one place. */
const canvases = new Map<string, Set<Draw>>();
const newest = new Map<
  string,
  { picture: ImageBitmap; width: number; height: number }
>();

const text = new TextDecoder();

/** A picture of a window: the length of its name, the page's size, the name, then a JPEG. */
export function receiveFrame(data: ArrayBuffer) {
  const view = new DataView(data);
  const length = view.getUint8(0);
  const width = view.getUint16(1);
  const height = view.getUint16(3);
  const window = text.decode(new Uint8Array(data, 5, length));
  void createImageBitmap(
    new Blob([new Uint8Array(data, 5 + length)], { type: "image/jpeg" }),
  )
    .then((picture) => {
      newest.get(window)?.picture.close();
      newest.set(window, { picture, width, height });
      for (const draw of canvases.get(window) ?? [])
        draw(picture, width, height);
    })
    .catch(() => {
      // One broken picture. The next one replaces it.
    })
    .finally(() => tell({ type: "drawn", window }));
}

/** Draws every new picture of a window, starting with the last one there is. */
export function showWindow(window: string, draw: Draw): () => void {
  const own = canvases.get(window) ?? new Set();
  own.add(draw);
  canvases.set(window, own);
  const last = newest.get(window);
  if (last) draw(last.picture, last.width, last.height);
  return () => {
    own.delete(draw);
    if (own.size === 0) canvases.delete(window);
  };
}

/** Another chat's windows can have the same names, so its pictures must not show here. */
export function forgetFrames() {
  for (const { picture } of newest.values()) picture.close();
  newest.clear();
}
