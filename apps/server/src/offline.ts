import { join } from "node:path";

import { LogFile } from "./log";
import { type Handlers, type OfflineMethod, reads } from "./reads";
import { Storage } from "./storage";
import { Store } from "./store";

/** Reads a data folder without a server. Null when there is nothing in it yet. */
export function openOffline(
  data: string,
): { handlers: Handlers<OfflineMethod>; close(): void } | null {
  const store = Store.read(data);
  if (!store) return null;
  const logs = join(data, "logs");
  const storage = new Storage(
    store,
    join(data, "chats"),
    new LogFile(logs).logger(),
  );
  return {
    handlers: reads({ store, storage, logs }),
    close: () => store.close(),
  };
}

export type { OfflineMethod } from "./reads";
