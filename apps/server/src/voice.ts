import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { SpeechModel, Voice } from "@chat-studio/contracts";

import type { SystemShape } from "./os/system";
import { Refusal } from "./refusal";

const NAME = "openrouter";
/** Read each time, so a test can put its own server in place. */
const api = () =>
  process.env.CHAT_STUDIO_OPENROUTER ?? "https://openrouter.ai/api/v1";

/** Turns scripts into speech through OpenRouter. The key stays in the system's own key store. */
export class Speaker {
  #models: Promise<SpeechModel[]> | null = null;

  constructor(readonly system: SystemShape) {}

  async setKey(key: string | null) {
    await this.system.writeSecret(NAME, key?.trim() ?? null);
    this.#models = null;
  }

  async status() {
    const hasKey = (await this.system.readSecret(NAME)) !== null;
    try {
      return { hasKey, models: await this.models(), problem: null };
    } catch (error) {
      return {
        hasKey,
        models: [],
        problem:
          error instanceof Refusal
            ? error.message
            : "OpenRouter cannot be reached. Check your connection.",
      };
    }
  }

  /** Models that speak. The list is OpenRouter's own, so new ones appear by themselves. */
  models(): Promise<SpeechModel[]> {
    this.#models ??= (async () => {
      const response = await fetch(`${api()}/models?output_modalities=speech`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok)
        throw new Refusal(
          "OpenRouter did not send its list of voices. Try again later.",
          "failed",
        );
      const { data } = (await response.json()) as {
        data: {
          id: string;
          name: string;
          supported_voices?: string[] | null;
          architecture?: { output_modalities?: string[] };
        }[];
      };
      return data
        .filter((model) =>
          model.architecture?.output_modalities?.includes("speech"),
        )
        .map((model) => ({
          id: model.id,
          name: model.name,
          voices: model.supported_voices ?? [],
        }));
    })().catch((error: unknown) => {
      this.#models = null;
      throw error;
    });
    return this.#models;
  }

  /** The sound for some words. The same words in the same voice are paid for once. */
  async speak(text: string, voice: Voice, cache: string): Promise<Uint8Array> {
    const name = createHash("sha256")
      .update(JSON.stringify([text, voice]))
      .digest("hex")
      .slice(0, 32);
    const file = join(cache, `${name}.mp3`);
    if (existsSync(file))
      return new Uint8Array(await Bun.file(file).arrayBuffer());
    const key = await this.system.readSecret(NAME);
    if (!key)
      throw new Refusal(
        "Narration needs an OpenRouter key. Add one in Settings, under Voice.",
        "missing",
      );
    const response = await fetch(`${api()}/audio/speech`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: voice.model,
        input: text,
        voice: voice.voice,
        response_format: "mp3",
        speed: voice.speed,
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      const why = (
        (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null
      )?.error?.message;
      if (response.status === 401)
        throw new Refusal(
          "OpenRouter did not accept the key. Check it in Settings, under Voice.",
          "refused",
        );
      if (response.status === 402)
        throw new Refusal(
          "Your OpenRouter account has no credit left.",
          "refused",
        );
      throw new Refusal(
        `OpenRouter could not speak the script. ${why ?? `It answered ${response.status}.`}`,
        "failed",
      );
    }
    const sound = new Uint8Array(await response.arrayBuffer());
    await mkdir(cache, { recursive: true, mode: 0o700 });
    await writeFile(`${file}.new`, sound);
    await rename(`${file}.new`, file);
    return sound;
  }
}
