---
description: Every chat-studio command, its flags, its JSON output and its exit codes.
---

<!-- Made by apps/docs/scripts/generate.ts. Change the code it describes, not this page. -->

# Command line

Every command works for a person at a terminal and for a program. A person gets tables and color. A program adds `--json` and gets one JSON value on standard output and nothing else.

The command acts on the Chat Studio that you installed. In the source code of Chat Studio, `bun run chat-studio` acts on the worktree you are in. Use `--instance` for another one.

## Commands

| Command | What it does | While the app is closed |
| --- | --- | --- |
| [`open`](#open) | Open Chat Studio in the browser, and start it if needed | Yes |
| [`status`](#status) | Show whether it runs and what it uses | Yes |
| [`instances`](#instances) | List every instance, one for each worktree that ran it | Yes |
| [`stop`](#stop) | Stop it, with its agents, browsers, encoders and the apps that agents started | Yes |
| [`login`](#login) | Start Chat Studio when you sign in to the computer, or not | Yes |
| [`clean`](#clean) | End what a crashed instance left running, and forget worktrees that are gone | Yes |
| [`chats list`](#chats-list) | List chats, newest first | Yes |
| [`chats show`](#chats-show) | Show what happened in a chat, and what went wrong | Yes |
| [`chats new`](#chats-new) | Ask for a video in a new chat | No |
| [`chats send`](#chats-send) | Send a message to a chat | No |
| [`chats pause`](#chats-pause) | Hold the agent before its next action | No |
| [`chats resume`](#chats-resume) | Let a paused agent go on | No |
| [`chats stop`](#chats-stop) | Stop the agent | No |
| [`chats delete`](#chats-delete) | Delete a chat with its videos and footage | No |
| [`videos`](#videos) | List finished videos, with their files and raw footage | Yes |
| [`settings`](#settings) | Show all settings, or one | Yes |
| [`settings set`](#settings-set) | Change a setting | No |
| [`logs`](#logs) | Read the app's own log | Yes |
| [`agents`](#agents) | List agents, their models and effort levels | No |
| [`storage`](#storage) | Show where videos are kept and how much space they use | Yes |

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | It worked |
| 1 | It did not work |
| 2 | The command was wrong |
| 3 | There is no such chat, video, setting or instance |
| 4 | Chat Studio is not running, and this command needs it |
| 5 | It needs a yes. Add `--yes` |

When a command fails with `--json`, it prints `{ "error": { "message": string, "hint": string | null, "code": number } }`.

## open

Open Chat Studio in the browser, and start it if needed.

```sh
chat-studio open [flags]
```

| Word or flag | What it means |
| --- | --- |
| `--no-browser` | Start it without opening a browser |
| `--chat <id>` | Go straight to a chat |

Examples:

```sh
chat-studio open
chat-studio open --chat latest
```

<details><summary>JSON output</summary>

```ts
{
  name: string
  checkout: string
  data: string
  url: string
  local: string
  pid: number
  startedAt: number
  version: string
  running: boolean
  working: number
  processes: {
    pid: number
    role: string
    name: string
    chat: string | null
    cpu: number
    bytes: number
  }[]
}
```

</details>

## status

Show whether it runs and what it uses.

```sh
chat-studio status
```

Examples:

```sh
chat-studio status
chat-studio status --json
```

<details><summary>JSON output</summary>

```ts
{
  running: boolean
  instance: {
    name: string
    checkout: string
    data: string
    url: string
    local: string
    pid: number
    startedAt: number
    version: string
    running: boolean
    working: number
    processes: {
      pid: number
      role: string
      name: string
      chat: string | null
      cpu: number
      bytes: number
    }[]
  } | null
}
```

</details>

## instances

List every instance, one for each worktree that ran it.

```sh
chat-studio instances
```

Examples:

```sh
chat-studio instances
```

<details><summary>JSON output</summary>

```ts
{
  name: string
  running: boolean
  url: string
  checkout: string
  data: string
  pid: number | null
}[]
```

</details>

## stop

Stop it, with its agents, browsers, encoders and the apps that agents started.

```sh
chat-studio stop [flags]
```

| Word or flag | What it means |
| --- | --- |
| `--all` | Stop every instance |

Examples:

```sh
chat-studio stop
chat-studio stop --all
```

<details><summary>JSON output</summary>

```ts
{
  stopped: string[]
}
```

</details>

## login

Start Chat Studio when you sign in to the computer, or not. It starts in the background, without a browser. It is off until you turn it on. Only a person at a terminal can turn it on. To sign in to an agent, use the welcome page.

```sh
chat-studio login [action]
```

| Word or flag | What it means |
| --- | --- |
| `action` | “on”, “off” or “status”. “status” if left out |

Examples:

```sh
chat-studio login on
chat-studio login status --json
```

<details><summary>JSON output</summary>

```ts
{
  on: boolean
  problem: string | null
}
```

</details>

## clean

End what a crashed instance left running, and forget worktrees that are gone. Ends only programs that Chat Studio started, after checking that each one still is that program. It never deletes a chat or a video.

```sh
chat-studio clean
```

Examples:

```sh
chat-studio clean
```

<details><summary>JSON output</summary>

```ts
{
  ended: {
    instance: string
    pid: number
    name: string
  }[]
  forgotten: string[]
}
```

</details>

## chats list

List chats, newest first.

```sh
chat-studio chats list [flags]
```

| Word or flag | What it means |
| --- | --- |
| `--search <words>` | Only chats that contain all of these words |
| `--project <name>` | Only chats about this project |
| `--limit <n>` | At most this many. 20 if left out |

Examples:

```sh
chat-studio chats list
chat-studio chats list --search "send invoice" --json
```

<details><summary>JSON output</summary>

```ts
{
  id: string
  title: string
  turn: "working" | "paused" | "driving" | "question" | "yours"
  place: {
    project: string
    name: string
    worktree: string
    branch: string | null
    main: boolean
  } | null
  pinned: boolean
  unseen: boolean
  updatedAt: number
  createdAt: number
  since: number | null
  now: string | null
  progress: {
    step: number
    steps: number
  } | null
  videos: {
    id: string
    title: string
    version: number
    seconds: number
  }[]
  fresh: number
  files: number
  queued: number
  secondsWorked: number
  wrongTurns: number
  trouble: string | null
}[]
```

</details>

## chats show

Show what happened in a chat, and what went wrong. “problems” lists each action that did not work, with the exact action and what the app answered. “ended” is “done” when the agent finished, null while it still works, and otherwise why it ended.

```sh
chat-studio chats show <chat>
```

| Word or flag | What it means |
| --- | --- |
| `chat` | The chat's id, the start of it, or “latest” |

Examples:

```sh
chat-studio chats show latest
chat-studio chats show 3f2a91bc --json
```

<details><summary>JSON output</summary>

```ts
{
  id: string
  title: string
  turn: "working" | "paused" | "driving" | "question" | "yours"
  place: {
    project: string
    name: string
    worktree: string
    branch: string | null
    main: boolean
  } | null
  pinned: boolean
  unseen: boolean
  updatedAt: number
  createdAt: number
  since: number | null
  now: string | null
  progress: {
    step: number
    steps: number
  } | null
  videos: {
    id: string
    title: string
    version: number
    seconds: number
  }[]
  fresh: number
  files: number
  queued: number
  secondsWorked: number
  wrongTurns: number
  trouble: string | null
  timeline: {
    at: string
    who: "person" | "agent" | "video" | "app"
    text: string
    ok: boolean
  }[]
  problems: {
    at: string
    step: string
    action: string
    what: string
    detail: string
  }[]
  ended: string | null
}
```

</details>

## chats new

Ask for a video in a new chat. Mention a project with @ and its path, as you would in the app.

```sh
chat-studio chats new <text>… [flags]
```

| Word or flag | What it means |
| --- | --- |
| `text` | What the video should show |
| `--model <id>` | The model to use. See “chat-studio agents” |
| `--effort <level>` | The effort level, if the model has them |
| `--worktree <path>` | The checkout to work in |
| `--wait` | Wait until the agent is done or needs you |

Examples:

```sh
chat-studio chats new "Show how to export a report in @~/code/shop" --wait
```

<details><summary>JSON output</summary>

```ts
{
  id: string
  title: string
  turn: "working" | "paused" | "driving" | "question" | "yours"
  place: {
    project: string
    name: string
    worktree: string
    branch: string | null
    main: boolean
  } | null
  pinned: boolean
  unseen: boolean
  updatedAt: number
  createdAt: number
  since: number | null
  now: string | null
  progress: {
    step: number
    steps: number
  } | null
  videos: {
    id: string
    title: string
    version: number
    seconds: number
  }[]
  fresh: number
  files: number
  queued: number
  secondsWorked: number
  wrongTurns: number
  trouble: string | null
}
```

</details>

## chats send

Send a message to a chat. While the agent works, the message steers it. With --queue it waits until the agent is done. An open question is answered by it.

```sh
chat-studio chats send <chat> <text>… [flags]
```

| Word or flag | What it means |
| --- | --- |
| `chat` | The chat's id, the start of it, or “latest” |
| `text` | Your message |
| `--queue` | Send it when the agent is done |
| `--wait` | Wait until the agent is done or needs you |

Examples:

```sh
chat-studio chats send latest "Zoom in when it publishes" --wait
```

<details><summary>JSON output</summary>

```ts
{
  id: string
  title: string
  turn: "working" | "paused" | "driving" | "question" | "yours"
  place: {
    project: string
    name: string
    worktree: string
    branch: string | null
    main: boolean
  } | null
  pinned: boolean
  unseen: boolean
  updatedAt: number
  createdAt: number
  since: number | null
  now: string | null
  progress: {
    step: number
    steps: number
  } | null
  videos: {
    id: string
    title: string
    version: number
    seconds: number
  }[]
  fresh: number
  files: number
  queued: number
  secondsWorked: number
  wrongTurns: number
  trouble: string | null
}
```

</details>

## chats pause

Hold the agent before its next action.

```sh
chat-studio chats pause <chat>
```

| Word or flag | What it means |
| --- | --- |
| `chat` | The chat's id, the start of it, or “latest” |

Examples:

```sh
chat-studio chats pause latest
```

<details><summary>JSON output</summary>

```ts
{
  id: string
  title: string
  turn: "working" | "paused" | "driving" | "question" | "yours"
  place: {
    project: string
    name: string
    worktree: string
    branch: string | null
    main: boolean
  } | null
  pinned: boolean
  unseen: boolean
  updatedAt: number
  createdAt: number
  since: number | null
  now: string | null
  progress: {
    step: number
    steps: number
  } | null
  videos: {
    id: string
    title: string
    version: number
    seconds: number
  }[]
  fresh: number
  files: number
  queued: number
  secondsWorked: number
  wrongTurns: number
  trouble: string | null
}
```

</details>

## chats resume

Let a paused agent go on.

```sh
chat-studio chats resume <chat>
```

| Word or flag | What it means |
| --- | --- |
| `chat` | The chat's id, the start of it, or “latest” |

Examples:

```sh
chat-studio chats resume latest
```

<details><summary>JSON output</summary>

```ts
{
  id: string
  title: string
  turn: "working" | "paused" | "driving" | "question" | "yours"
  place: {
    project: string
    name: string
    worktree: string
    branch: string | null
    main: boolean
  } | null
  pinned: boolean
  unseen: boolean
  updatedAt: number
  createdAt: number
  since: number | null
  now: string | null
  progress: {
    step: number
    steps: number
  } | null
  videos: {
    id: string
    title: string
    version: number
    seconds: number
  }[]
  fresh: number
  files: number
  queued: number
  secondsWorked: number
  wrongTurns: number
  trouble: string | null
}
```

</details>

## chats stop

Stop the agent.

```sh
chat-studio chats stop <chat>
```

| Word or flag | What it means |
| --- | --- |
| `chat` | The chat's id, the start of it, or “latest” |

Examples:

```sh
chat-studio chats stop latest
```

<details><summary>JSON output</summary>

```ts
{
  id: string
  title: string
  turn: "working" | "paused" | "driving" | "question" | "yours"
  place: {
    project: string
    name: string
    worktree: string
    branch: string | null
    main: boolean
  } | null
  pinned: boolean
  unseen: boolean
  updatedAt: number
  createdAt: number
  since: number | null
  now: string | null
  progress: {
    step: number
    steps: number
  } | null
  videos: {
    id: string
    title: string
    version: number
    seconds: number
  }[]
  fresh: number
  files: number
  queued: number
  secondsWorked: number
  wrongTurns: number
  trouble: string | null
}
```

</details>

## chats delete

Delete a chat with its videos and footage. Says what will go and asks first. A program must add --yes. A working chat is stopped first.

```sh
chat-studio chats delete <chat> [flags]
```

| Word or flag | What it means |
| --- | --- |
| `chat` | The chat's id, the start of it, or “latest” |
| `--yes` | Do not ask |

Examples:

```sh
chat-studio chats delete 3f2a91bc
chat-studio chats delete 3f2a91bc --yes --json
```

<details><summary>JSON output</summary>

```ts
{
  chat: string
  title: string
  videos: number
  bytes: number
}
```

</details>

## videos

List finished videos, with their files and raw footage. The last one made comes first. “newest” marks the newest version of each video, “seconds” is its length, and “madeAt” is in milliseconds since 1970.

```sh
chat-studio videos [flags]
```

| Word or flag | What it means |
| --- | --- |
| `--chat <id>` | Only videos of this chat |
| `--all` | Also older versions |

Examples:

```sh
chat-studio videos
chat-studio videos --chat latest --json
```

<details><summary>JSON output</summary>

```ts
{
  id: string
  version: number
  title: string
  kind: "recorded" | "drawn"
  seconds: number
  width: number
  height: number
  chapters: {
    at: number
    label: string
  }[]
  bytes: number
  change?: string
  narrated?: boolean
  chat: string
  chatTitle: string
  project: string | null
  newest: boolean
  file: string
  edit: string
  footage: string[]
  madeAt: number
}[]
```

</details>

## settings

Show all settings, or one.

```sh
chat-studio settings [key]
```

| Word or flag | What it means |
| --- | --- |
| `key` | One setting |

Examples:

```sh
chat-studio settings
chat-studio settings videoSize --json
```

<details><summary>JSON output</summary>

```ts
{ [name: string]: unknown }
```

</details>

## settings set

Change a setting. It changes the app at once, and the videos that are made from now on. Finished videos stay as they are. A value that is not plain text is written as JSON, such as true, 80 or '{"backdrop":"paper"}'. For “look”, give only the parts to change.

```sh
chat-studio settings set <key> <value>…
```

| Word or flag | What it means |
| --- | --- |
| `key` | The setting |
| `value` | Its new value |

Examples:

```sh
chat-studio settings set captions false
chat-studio settings set videoSize 1080×1920
chat-studio settings set look '{"backdrop":"paper"}'
```

<details><summary>JSON output</summary>

```ts
{ [name: string]: unknown }
```

</details>

## logs

Read the app's own log. With --follow it keeps printing until you press Ctrl+C. With --json as well, it prints one entry per line.

```sh
chat-studio logs [flags]
```

| Word or flag | What it means |
| --- | --- |
| `--follow` | Keep printing new lines |
| `--level <level>` | debug, info, warn or error. info if left out |
| `--chat <id>` | Only lines about this chat |
| `--limit <n>` | How many lines. 50 if left out |

Examples:

```sh
chat-studio logs --follow
chat-studio logs --level error --json
```

<details><summary>JSON output</summary>

```ts
{
  at: string
  level: "debug" | "info" | "warn" | "error"
  message: string
  chat?: string
  data?: { [name: string]: unknown }
}[]
```

</details>

## agents

List agents, their models and effort levels.

```sh
chat-studio agents
```

Examples:

```sh
chat-studio agents --json
```

<details><summary>JSON output</summary>

```ts
{
  id: string
  name: string
  state: "ready" | "missing" | "signedOut" | "broken"
  problem: string | null
  installs: string
  setup: {
    at: "installing"
    said: string
  } | {
    at: "starting"
  } | {
    at: "browser"
    url: string
    takesCode: boolean
  } | {
    at: "checking"
  } | {
    at: "failed"
    during: "install" | "signIn"
    problem: string
  } | null
  canSteer: boolean
  models: {
    id: string
    name: string
    detail: string
    efforts: string[]
  }[]
}[]
```

</details>

## storage

Show where videos are kept and how much space they use.

```sh
chat-studio storage
```

Examples:

```sh
chat-studio storage
```

<details><summary>JSON output</summary>

```ts
{
  folder: string
  isDefault: boolean
  videos: {
    count: number
    bytes: number
  }
  footage: number
  other: number
  free: number
  move: {
    to: string
    done: number
    total: number
    state: "moving" | "failed" | "finished"
    problem: string | null
  } | null
}
```

</details>
