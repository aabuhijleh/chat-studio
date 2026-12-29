import type { Problem } from "@chat-studio/contracts";

/** Something that will not be done, in words a person or an agent can act on. Anything else thrown is a bug. */
export class Refusal extends Error {
  constructor(
    message: string,
    readonly code: Problem["code"] = "refused",
  ) {
    super(message);
    this.name = "Refusal";
  }
}

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
