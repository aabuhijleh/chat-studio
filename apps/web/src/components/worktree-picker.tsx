import type { Place, Project, Worktree } from "@chat-studio/contracts";
import { nameOf } from "@chat-studio/contracts";
import { GitBranchIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { call } from "~/session/api";
import { choosePlace } from "~/session/studio";

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

/** The project a path is in. Null while it is looked up, and when there is none. */
export function useProject(path: string | null): Project | null {
  const [project, setProject] = useState<{
    path: string;
    found: Project | null;
  } | null>(null);
  useEffect(() => {
    if (!path) return;
    let current = true;
    const timer = setTimeout(
      () =>
        void call("projects.find", { path }).then(
          (found) => current && setProject({ path, found }),
          () => {},
        ),
      120,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [path]);
  return path && project?.path === path ? project.found : null;
}

const describe = (tree: Worktree) =>
  tree.branch ?? `No branch, at ${tree.commit}`;

/** Lists every checkout of a repository. One that is gone is shown, but cannot be chosen. */
export function WorktreeSelect({
  project,
  value,
  disabled = false,
  onChange,
}: {
  project: Project;
  value: string;
  disabled?: boolean;
  onChange: (path: string) => void;
}) {
  const items = Object.fromEntries(
    project.worktrees.map((tree) => [tree.path, describe(tree)]),
  );
  return (
    <Select
      value={value}
      items={items}
      disabled={disabled}
      onValueChange={(next) => next && onChange(next)}
    >
      <SelectTrigger variant="ghost" size="xs" aria-label="Worktree">
        <GitBranchIcon />
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {project.worktrees.map((tree) => (
          <SelectItem key={tree.path} value={tree.path} disabled={tree.missing}>
            <span className="flex flex-col">
              <span>{describe(tree)}</span>
              <span className="text-xs text-muted-foreground">
                {tree.main
                  ? "Main checkout"
                  : tree.missing
                    ? `${nameOf(tree.path)}, its folder is gone`
                    : nameOf(tree.path)}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** In a chat's header: which checkout it works in, and a way to another one while the agent rests. */
export function ChatWorktree({
  chat,
  place,
  busy,
}: {
  chat: string;
  place: Place;
  busy: boolean;
}) {
  const project = useProject(place.project);
  if (!project || project.worktrees.length < 2) return null;
  const known = project.worktrees.some(({ path }) => path === place.worktree);
  return (
    <WorktreeSelect
      project={
        known
          ? project
          : {
              ...project,
              worktrees: [
                {
                  path: place.worktree,
                  branch: place.branch,
                  main: false,
                  commit: "",
                  missing: true,
                  locked: false,
                },
                ...project.worktrees,
              ],
            }
      }
      value={place.worktree}
      disabled={busy}
      onChange={(path) => choosePlace(chat, path)}
    />
  );
}
