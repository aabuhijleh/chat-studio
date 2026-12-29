import {
  API,
  type InputOf,
  type Method,
  type OutputOf,
  type Problem,
} from "./api";

/** An answer from the server that says no, in words for a person. */
export class ApiError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.message);
    this.name = "ApiError";
  }
}

export type Call = <M extends Method>(
  method: M,
  ...input: Record<never, never> extends InputOf<M>
    ? [InputOf<M>?]
    : [InputOf<M>]
) => Promise<OutputOf<M>>;

/** The one way to reach a server. The web app, the CLI and the tests all use it. */
export const createClient =
  (base: string, options: RequestInit = {}): Call =>
  async (method, ...[input]) => {
    let response: Response;
    try {
      response = await fetch(`${base}/api/${method}`, {
        ...options,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input ?? {}),
      });
    } catch {
      throw new ApiError({
        code: "failed",
        message: "Chat Studio does not answer. It may have been closed.",
      });
    }
    const answer = (await response.json().catch(() => null)) as
      | { ok: true; value: OutputOf<typeof method> }
      | { ok: false; problem: Problem }
      | null;
    if (!answer)
      throw new ApiError({
        code: "failed",
        message: `Chat Studio answered ${response.status}.`,
      });
    if (!answer.ok) throw new ApiError(answer.problem);
    return answer.value;
  };

export const METHODS = Object.keys(API) as Method[];
