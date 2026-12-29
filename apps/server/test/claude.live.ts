/** Runs the provider suite against the real Claude. It uses your plan, so “bun run test:live” runs it, not “bun test”. */
import { claude } from "../src/agents/claude/claude";
import { providerSuite } from "./provider-suite";

providerSuite(
  "Claude",
  claude,
  (models) => models.find((id) => id === "haiku") ?? models[0]!,
);
