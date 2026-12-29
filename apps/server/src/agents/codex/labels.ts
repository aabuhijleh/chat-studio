import { basename } from "node:path";

/** The parts of Codex's own work that Chat Studio shows. */
export type Item =
  | {
      type: "commandExecution";
      id: string;
      command: string;
      commandActions: {
        type: "read" | "listFiles" | "search" | "unknown";
        command: string;
        name?: string;
        query?: string | null;
      }[];
      status: "inProgress" | "completed" | "failed" | "declined";
      aggregatedOutput: string | null;
    }
  | {
      type: "fileChange";
      id: string;
      changes: {
        path: string;
        kind: { type: string; move_path?: string | null };
      }[];
      status: "inProgress" | "completed" | "failed" | "declined";
    }
  | { type: "webSearch"; id: string; query: string }
  | { type: "agentMessage"; id: string; text: string }
  | { type: "userMessage"; id: string; clientId: string | null };

/** Says what one of Codex's own tools is doing, in words a person would use. Null for what is not a tool. */
export function describe(item: Item): { label: string; detail: string } | null {
  switch (item.type) {
    case "commandExecution": {
      const [action, ...more] = item.commandActions;
      // Codex wraps each command in a call of the shell. People want to see what is inside.
      const detail =
        action && more.length === 0 ? action.command : item.command;
      if (action?.type === "read")
        return { label: `Reading ${action.name ?? "a file"}`, detail };
      if (action?.type === "search" && action.query)
        return {
          label: `Searching for ${action.query.slice(0, 60)}`,
          detail,
        };
      if (action?.type === "listFiles")
        return { label: "Looking at files", detail };
      return { label: "Running a command", detail };
    }
    case "fileChange": {
      const paths = item.changes.map(({ path }) => path);
      return {
        label:
          paths.length === 1
            ? `Writing ${basename(paths[0]!)}`
            : `Writing ${paths.length} files`,
        detail: paths.join("\n"),
      };
    }
    case "webSearch":
      return { label: "Searching the web", detail: item.query };
    default:
      return null;
  }
}
