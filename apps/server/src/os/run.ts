import { messageOf } from "../refusal";

/** Runs a program of the system to its end. One that cannot start is a failure like any other. */
export async function run(
  command: string[],
  options: {
    input?: string;
    env?: Record<string, string | undefined>;
    /** In milliseconds. For programs that may wait for a person who is not there. */
    timeout?: number;
  } = {},
) {
  try {
    const child = Bun.spawn(command, {
      stdin: options.input === undefined ? "ignore" : new Blob([options.input]),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, ...options.env },
      ...(options.timeout && { timeout: options.timeout }),
    });
    const [out, problem, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { out: out.trim(), problem: problem.trim(), code };
  } catch (error) {
    return { out: "", problem: messageOf(error), code: 127 };
  }
}

/** Starts something that may stay open, such as a browser. It outlives us, and it failed only if it ends at once. */
export async function launch(command: string[]): Promise<number> {
  try {
    const child = Bun.spawn(command, {
      stdio: ["ignore", "ignore", "ignore"],
      detached: true,
    });
    child.unref();
    return await Promise.race([child.exited, Bun.sleep(3000).then(() => 0)]);
  } catch {
    return 127;
  }
}
