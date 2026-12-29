import type {
  Action,
  Box,
  Shot,
  Span,
  Take,
  TakeStep,
  Zoom,
} from "@chat-studio/contracts";

/** The longest a wait may last on screen, in milliseconds. */
const PATIENCE = 900;
const FASTEST = 12;
/** Time to read what a step led to. */
const REST = 900;

/** Plays waits fast and everything else at its real speed. */
export function paceOf(step: TakeStep, actions: readonly Action[]): Span[] {
  const spans: Span[] = [];
  let at = step.from;
  const add = (to: number, rate: number) => {
    if (to - at > 1) spans.push({ from: at, to, rate });
    at = Math.max(at, to);
  };
  for (const wait of actions.filter(
    (action) => action.kind === "wait" || action.kind === "open",
  )) {
    const length = wait.to - wait.from;
    if (length <= PATIENCE || wait.from < at) continue;
    add(wait.from + PATIENCE * 0.4, 1);
    const fast = length - PATIENCE * 0.8;
    add(
      wait.to - PATIENCE * 0.4,
      Math.min(FASTEST, Math.max(1, fast / (PATIENCE * 0.4))),
    );
  }
  add(step.to, 1);
  return spans;
}

const union = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
};

/** Grows a box to a part of the window that is comfortable to look at. */
export function framing(
  box: Box,
  window: { width: number; height: number },
  share = 0.56,
): Box {
  const width = Math.min(
    window.width,
    Math.max(box.width * 1.3, window.width * share),
  );
  const height = Math.min(
    window.height,
    Math.max(box.height * 1.3, window.height * share),
  );
  const within = (value: number, size: number, limit: number) =>
    Math.min(Math.max(value, 0), limit - size);
  return {
    x: within(box.x + box.width / 2 - width / 2, width, window.width),
    y: within(box.y + box.height / 2 - height / 2, height, window.height),
    width,
    height,
  };
}

/** Moves closer while a step works in one small part of one window, then back out to show the result. */
export function zoomsOf(
  step: TakeStep,
  actions: readonly Action[],
  take: Take,
): Zoom[] {
  const pointed = actions.filter((action) => action.point && action.box);
  const [first] = pointed;
  if (!first || new Set(pointed.map((action) => action.window)).size > 1)
    return [];
  const window = take.windows.find(({ id }) => id === first.window);
  if (!window) return [];
  const area = union(pointed.map((action) => action.box!));
  if (area.width > window.width * 0.45 || area.height > window.height * 0.45)
    return [];
  const from = Math.max(step.from, first.from - 200);
  // The last click often changes the whole page, so the camera starts back out with it.
  const to = Math.min(step.to, pointed.at(-1)!.at + 750);
  // A quick look in and straight out again only makes people dizzy.
  if (to - from < 2600) return [];
  return [{ window: first.window, box: framing(area, window), from, to }];
}

/** How long a caption needs on screen to be read once, calmly. */
const readingTime = (caption: string) =>
  caption ? 1300 + caption.length * 42 : 0;

/** The first cut of a take: one shot per step, with waits shortened and gentle zooms. */
export function cut(take: Take, zoom = true): Shot[] {
  return take.steps.map((step) => {
    const actions = take.actions.filter((action) => action.step === step.id);
    const spans = paceOf(step, actions);
    const length = spans.reduce(
      (sum, span) => sum + (span.to - span.from) / span.rate,
      0,
    );
    const rest = step === take.steps.at(-1) ? REST : 0;
    return {
      id: step.id,
      title: step.title,
      caption: step.caption,
      narration: step.narration,
      take: take.id,
      spans,
      layout: "auto",
      zooms: zoom ? zoomsOf(step, actions, take) : [],
      hold: Math.max(rest, Math.round(readingTime(step.caption) - length)),
    };
  });
}
