/** How the CLI looks. Color only for a person at a terminal, never for a pipe or with NO_COLOR. */
export interface Style {
  bold: (text: string) => string;
  dim: (text: string) => string;
  red: (text: string) => string;
  green: (text: string) => string;
  yellow: (text: string) => string;
  blue: (text: string) => string;
  /** A link you can click, where the terminal knows how. */
  link: (text: string, url: string) => string;
}

export function styleFor(color: boolean): Style {
  const paint = (open: number, close: number) => (text: string) =>
    color && text ? `\u001b[${open}m${text}\u001b[${close}m` : text;
  return {
    bold: paint(1, 22),
    dim: paint(2, 22),
    red: paint(31, 39),
    green: paint(32, 39),
    yellow: paint(33, 39),
    blue: paint(34, 39),
    link: (text, url) =>
      color ? `\u001b]8;;${url}\u0007${text}\u001b]8;;\u0007` : text,
  };
}

export const wantsColor = (stream: { isTTY?: boolean }) =>
  !process.env.NO_COLOR &&
  process.env.TERM !== "dumb" &&
  (Boolean(process.env.FORCE_COLOR) || stream.isTTY === true);

export const width = (text: string) => Bun.stringWidth(text);

const cut = (text: string, size: number) => {
  if (width(text) <= size) return text;
  let kept = "";
  for (const letter of Bun.stripANSI(text)) {
    if (width(kept) + width(letter) > size - 1) break;
    kept += letter;
  }
  return `${kept}…`;
};

export interface Column {
  title: string;
  right?: boolean;
  /** Gives way first when the terminal is narrow. */
  flexible?: boolean;
  paint?: (text: string) => string;
}

/** Rows in columns that fit the terminal. */
export function table(
  columns: Column[],
  rows: string[][],
  style: Style,
  limit = process.stdout.columns || 120,
): string {
  const sizes = columns.map((column, i) =>
    Math.max(width(column.title), ...rows.map((row) => width(row[i] ?? ""))),
  );
  const gaps = 2 * (columns.length - 1);
  const flexible = columns.flatMap((column, i) => (column.flexible ? [i] : []));
  for (
    let over = sizes.reduce((sum, size) => sum + size, gaps) - limit;
    over > 0 && flexible.length > 0;
  ) {
    const widest = flexible.reduce((a, b) => (sizes[a]! >= sizes[b]! ? a : b));
    if (sizes[widest]! <= 12) break;
    sizes[widest]!--;
    over--;
  }
  const line = (cells: string[], paint: (text: string, i: number) => string) =>
    cells
      .map((cell, i) => {
        const text = cut(cell, sizes[i]!);
        const space = " ".repeat(Math.max(0, sizes[i]! - width(text)));
        return columns[i]!.right
          ? space + paint(text, i)
          : paint(text, i) + space;
      })
      .join("  ")
      .trimEnd();
  return [
    line(
      columns.map((column) => column.title),
      (text) => style.dim(text),
    ),
    ...rows.map((row) =>
      line(row, (text, i) => columns[i]!.paint?.(text) ?? text),
    ),
  ].join("\n");
}
