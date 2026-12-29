import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { homeFolder, instances, lock } from "./instance/instance";
import { Processes } from "./instance/processes";
import { LogFile } from "./log";

/** Ends what crashed instances left running. A running instance looks after itself and is not touched. */
export async function cleanUp(): Promise<{
  ended: { instance: string; pid: number; name: string }[];
  forgotten: string[];
}> {
  const ended: { instance: string; pid: number; name: string }[] = [];
  const forgotten: string[] = [];
  for (const { instance, running } of await instances()) {
    if (running) continue;
    if (existsSync(join(instance.data, "processes"))) {
      // Holding the lock keeps a server from starting in the middle of this.
      let release: () => void;
      try {
        release = lock(instance.data);
      } catch {
        continue;
      }
      try {
        const log = new LogFile(join(instance.data, "logs")).logger();
        const processes = new Processes(
          instance.data,
          `clean-${crypto.randomUUID()}`,
          log,
        );
        for (const each of await processes.sweep(true))
          ended.push({ instance: instance.name, ...each });
      } finally {
        release();
      }
    }
    if (!existsSync(instance.checkout)) {
      rmSync(join(homeFolder(), "instances", `${instance.name}.json`), {
        force: true,
      });
      forgotten.push(instance.name);
    }
  }
  return { ended, forgotten };
}
