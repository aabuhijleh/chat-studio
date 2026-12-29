/** Runs the provider suite against the real Codex. It uses your plan, so “bun run test:live” runs it, not “bun test”. */
import { codex } from "../src/agents/codex/codex";
import { providerSuite } from "./provider-suite";

providerSuite(
  "Codex",
  codex,
  (models) => models.find((id) => id.includes("luna")) ?? models.at(-1)!,
);
