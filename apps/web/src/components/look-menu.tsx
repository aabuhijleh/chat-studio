import {
  presetOf,
  type PresetId,
  PRESETS,
  withPreset,
} from "@chat-studio/contracts";
import { AgentCursor } from "@chat-studio/film/cursor";
import { Link } from "@tanstack/react-router";
import { MousePointer2Icon, SlidersHorizontalIcon } from "lucide-react";

import { settings, updateLook, useSetting } from "~/settings";

import { Tip } from "./tip";
import { Button } from "./ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "./ui/menu";

/** Changes the whole look from the chat, with a way to the finer controls. */
export function LookMenu() {
  const look = useSetting("look");
  return (
    <Menu>
      <Tip label="Cursor and look">
        <MenuTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label="Cursor and look"
            />
          }
        >
          <MousePointer2Icon />
        </MenuTrigger>
      </Tip>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>Look</MenuGroupLabel>
          <MenuRadioGroup
            value={presetOf(look) ?? "own"}
            onValueChange={(id) =>
              updateLook(withPreset(settings.get().look, id as PresetId))
            }
          >
            {(Object.keys(PRESETS) as PresetId[]).map((id) => (
              <MenuRadioItem key={id} value={id}>
                <span className="flex items-center gap-2.5">
                  <span className="flex size-4 items-start justify-start">
                    <AgentCursor
                      style={{
                        ...look.cursor,
                        ...PRESETS[id].cursor,
                        size: PRESETS[id].cursor.shape === "spot" ? 0 : 16,
                      }}
                    />
                    {PRESETS[id].cursor.shape === "spot" && (
                      <span
                        className="m-auto size-3 rounded-full border-2 border-white"
                        style={{ background: PRESETS[id].cursor.color }}
                      />
                    )}
                  </span>
                  {PRESETS[id].label}
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem
          render={<Link to="/settings/$page" params={{ page: "look" }} />}
        >
          <SlidersHorizontalIcon />
          Cursor, clicks and more
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
