import { claude } from "./claude/claude";
import { codex } from "./codex/codex";
import type { AgentProvider } from "./provider";

/** Every agent Chat Studio can use, in the order you see them. */
export const PROVIDERS: AgentProvider[] = [claude, codex];
