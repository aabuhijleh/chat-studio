import { Context, Layer } from "effect";

import { HOST } from "./host";
import { linux } from "./linux";
import { mac } from "./mac";
import type { SystemShape } from "./shape";
import { wsl } from "./wsl";

export type { SystemShape };

export const system: SystemShape = { mac, linux, wsl }[HOST];

export class System extends Context.Service<System, SystemShape>()(
  "chat-studio/System",
) {
  static readonly layer = Layer.succeed(System, system);
}
