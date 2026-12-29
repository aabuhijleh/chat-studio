import { useState } from "react";

import { call } from "~/session/api";
import { voice } from "~/session/studio";
import { updateSettings, useSettings } from "~/settings";
import { notify } from "~/ui";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Row, Section, SelectControl, SliderRow, SwitchRow } from "./parts";

export function VoiceSettings() {
  const status = voice.use();
  const { voiceModel, voice: name } = useSettings();
  const [key, setKey] = useState("");
  const models = status?.models ?? [];
  const model =
    models.find(({ id }) => id === voiceModel) ??
    models.find(({ id }) => id.startsWith("elevenlabs/")) ??
    models[0];
  const save = (value: string | null) =>
    void call("voice.setKey", { key: value }).then(
      () => {
        setKey("");
        notify(
          value ? "The key is saved on this computer." : "The key is removed.",
        );
      },
      (error: Error) => notify(error.message),
    );
  return (
    <>
      <Section title="OpenRouter">
        <Row
          id="apiKey"
          control={
            status?.hasKey ? (
              <div className="flex items-center gap-3 text-sm">
                <span className="text-success-foreground">Saved</span>
                <Button variant="outline" size="sm" onClick={() => save(null)}>
                  Remove
                </Button>
              </div>
            ) : (
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (key.trim()) save(key);
                }}
              >
                <Input
                  type="password"
                  autoComplete="off"
                  aria-label="OpenRouter key"
                  placeholder="sk-or-…"
                  className="w-52"
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                />
                <Button type="submit" size="sm" disabled={!key.trim()}>
                  Save
                </Button>
              </form>
            )
          }
        />
      </Section>
      <Section
        title="Narration"
        note={
          status?.problem ??
          (status && !status.hasKey
            ? "Add a key first. OpenRouter charges your account for each video."
            : undefined)
        }
      >
        <SwitchRow id="narrate" />
        {model && (
          <Row
            id="voiceModel"
            control={
              <SelectControl
                label="Voice model"
                value={model.id}
                options={Object.fromEntries(
                  models.map((each) => [each.id, each.name]),
                )}
                onChange={(id) =>
                  updateSettings({
                    voiceModel: id,
                    voice:
                      models.find((each) => each.id === id)?.voices[0] ?? "",
                  })
                }
              />
            }
          />
        )}
        {model && model.voices.length > 0 && (
          <Row
            id="voice"
            control={
              <SelectControl
                label="Voice"
                value={model.voices.includes(name) ? name : model.voices[0]!}
                options={Object.fromEntries(
                  model.voices.map((each) => [each, each]),
                )}
                onChange={(next) =>
                  updateSettings({ voiceModel: model.id, voice: next })
                }
              />
            }
          />
        )}
        <SliderRow id="voiceSpeed" min={70} max={130} step={5} unit="%" />
      </Section>
    </>
  );
}
