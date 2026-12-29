import type { FrameLocator, Locator, Page } from "playwright-core";

import { Refusal } from "../refusal";

type Value = string | number | boolean | RegExp | { [key: string]: Value };
interface Call {
  name: string;
  args: Value[];
}

const STARTS = new Set([
  "getByRole",
  "getByText",
  "getByLabel",
  "getByPlaceholder",
  "getByTestId",
  "getByTitle",
  "getByAltText",
  "locator",
  "frameLocator",
]);
const FOLLOWS = new Set([
  ...STARTS,
  "first",
  "last",
  "nth",
  "filter",
  "contentFrame",
]);

/** Reads `getByRole('button', { name: 'Publish' }).first()` without running it as code. */
export function parseLocator(source: string): Call[] {
  let at = 0;
  const fail = (what: string): never => {
    throw new Refusal(
      `“${source}” is not an element I can find: ${what}. Use a ref such as e12, or getByRole('button', { name: 'Save' }).`,
      "invalid",
    );
  };
  const space = () => {
    while (/\s/.test(source[at] ?? "")) at++;
  };
  const take = (char: string) => {
    space();
    if (source[at] !== char) fail(`expected ${char} at position ${at}`);
    at++;
  };
  const next = () => {
    space();
    return source[at];
  };
  const word = () => {
    space();
    const match = /^[A-Za-z_$][\w$]*/.exec(source.slice(at));
    if (!match) return fail(`expected a name at position ${at}`);
    at += match[0].length;
    return match[0];
  };
  const text = (quote: string) => {
    let value = "";
    for (at++; source[at] !== quote; at++) {
      if (at >= source.length) fail("a quote is not closed");
      if (source[at] === "\\") {
        at++;
        value +=
          source[at] === "n"
            ? "\n"
            : source[at] === "t"
              ? "\t"
              : (source[at] ?? "");
      } else value += source[at];
    }
    at++;
    return value;
  };
  const value = (): Value => {
    const char = next();
    if (char === "'" || char === '"' || char === "`") return text(char);
    if (char === "/") {
      const match = /^\/((?:\\.|\[(?:\\.|[^\]])*\]|[^/\\])+)\/([a-z]*)/.exec(
        source.slice(at),
      );
      if (!match) return fail("the pattern is not closed");
      at += match[0].length;
      return new RegExp(match[1]!, match[2]);
    }
    if (char === "{") {
      at++;
      const object: { [key: string]: Value } = {};
      while (next() !== "}") {
        const key = next() === "'" || next() === '"' ? text(next()!) : word();
        take(":");
        object[key] = value();
        if (next() === ",") at++;
      }
      at++;
      return object;
    }
    const number = /^-?\d+(\.\d+)?/.exec(source.slice(at));
    if (number) {
      at += number[0].length;
      return Number(number[0]);
    }
    const name = word();
    if (name === "true" || name === "false") return name === "true";
    return fail(`${name} is not a value`);
  };
  const calls: Call[] = [];
  if (source.trim().startsWith("page.")) at = source.indexOf(".") + 1;
  for (;;) {
    const name = word();
    if (!(calls.length === 0 ? STARTS : FOLLOWS).has(name))
      fail(`${name} is not supported`);
    take("(");
    const args: Value[] = [];
    while (next() !== ")") {
      args.push(value());
      if (next() === ",") at++;
    }
    at++;
    calls.push({ name, args });
    if (next() === undefined) return calls;
    take(".");
  }
}

/** Finds the element for a ref from a snapshot, or for a locator. */
export function locate(page: Page, target: string): Locator {
  if (/^(f\d+)?e\d+$/.test(target.trim()))
    return page.locator(`aria-ref=${target.trim()}`);
  let at: Page | Locator | FrameLocator = page;
  for (const { name, args } of parseLocator(target))
    at = (at as unknown as Record<string, (...args: Value[]) => Locator>)[
      name
    ]!(...args);
  return at as Locator;
}
