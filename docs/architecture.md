# How Chat Studio is built

This page is for people who change the code. The [user docs](./user/README.md) say what the app does.

| Folder | What is in it |
| --- | --- |
| `packages/contracts` | The typed API, the chat's events and rules, and the shape of videos and settings. The server, web app and CLI all use it. |
| `packages/film` | Works out what each frame of a video shows, and draws it as a web page. |
| `apps/server` | Owns the chats, agents, browsers, recordings and files. |
| `apps/web` | The interface. It reaches the server only through the API. |
| `apps/cli` | The `chat-studio` command, on the same API. |
| `apps/test-app` | Ledger, a small app with several windows. It logs its own events, and the tests compare that log with the video. |
| `apps/marketing`, `apps/docs` | The site, and the pages around `docs/user`. |
| `skills/chat-studio` | Teaches agents to use the CLI. |
| `docs/models` | The TLA+ models, and how to run them. |

Other pages: [experiments](./experiments.md) and [performance](./performance.md).

## From a message to a video

1. The web app sends a message. `Chats` decides what it means, and saves the result as events.
2. The chat's agent starts, or gets the message in the middle of its work.
3. The agent calls Chat Studio's tools, such as `open_window`, `act` and `record`. They work in the chat's own browser.
4. `record` runs a script with the camera on. It keeps every window's pictures and a timed list of actions, called a take.
5. The maker turns takes into an edit: shots, zooms, captions and sound.
6. The renderer draws only the shots that changed, and ffmpeg joins them.

A chat is its list of events. The state you see is worked out from them, by the same function everywhere.

## State machines

Each machine has one owner. Nothing else changes its state.

### On the server

| Machine | States | Events | Never allowed | Owner | Tests |
| --- | --- | --- | --- | --- | --- |
| **Chat turn** | yours, working, paused, driving, question | send, queue, take back, answer, pause, resume, take control, hand back, stop, run ended | A hold, a question or open work without a run. One message twice. | `decide` and `evolve` in `packages/contracts/src/chat.ts` | `chat.test.ts`: 1,500 random orders. `control.test.ts`: random commands. |
| **Agent run** | in line, working, waits for you, ending | place free, message handed over, agent idle, stop, agent failed | An end with an unread message. News from a stopped run. More runs at work than you allow. | `Chats` in `chat/chats.ts` | TLA+ `ChatRun`, `races.test.ts`, `control.test.ts` |
| **Windows** | opening, open, active, closed | page opened, page closed, focus, browser lost | An active window that is closed. A listed window that is gone. | `Chrome` in `browser/chrome.ts` | `control.test.ts`, `crash.film.ts` |
| **Control** | the agent has the windows, held, you have them | take control, hand back, resume, stop | Your keys and the agent's at the same time. A key that overtakes a click. | The chat's `hold`, with `Live` in `live.ts` for your input | `control.test.ts` |
| **Recording** | none, camera on, saved, thrown away | start, window opened, action done, hold, stop, browser lost | Half a take on disk. | `record` in `browser/recorder.ts` | `recording.film.ts`, `crash.film.ts` |
| **Render** | in line, drawing, joined, thrown away | job added, frame drawn, stop, encoder lost, quiet for 20 seconds | Two jobs at once. A version without its file. | `Renderer` in `video/renderer.ts`, `Maker` in `video/maker.ts` | `crash.film.ts`, `recording.film.ts` |
| **Delete** | asked, stopping, files going, gone | delete, stopped, files removed, crash | A deleted chat that comes back. A file outside the chat's folder that is removed. | `Chats.delete`, with the store's `deleting` list | `control.test.ts`, `crash.film.ts` |
| **Storage move** | none, copying, switched, clearing, failed | move, folder copied, folder switched, old files removed, crash | A folder in use that lacks a video. Older videos in the new folder that are lost. Two moves at once. | `Storage` in `storage.ts` | TLA+ `StorageMove`, `races.test.ts`, `crash.film.ts` |
| **App instance** | starting, running, stopping, stopped, crashed | start, ready, stop, parent gone, crash, clean | Two servers on one data folder. A process that outlives a stop. A killed process that is not ours. | `main.ts` and `server.ts`, with the lock in `instance/instance.ts` | `crash.film.ts`, `cli.test.ts` |

### In the page

| Machine | States | Events | Never allowed | Owner | Tests |
| --- | --- | --- | --- | --- | --- |
| **Connection** | connecting, open, waiting | opened, closed, timer, page seen again | Two sockets. | `session/connection.ts` | `screens.test.ts` |
| **Composer** | empty, writing, sending, unsure | type, attach, send, server said yes or no, connection lost | A message that is lost. A message that arrives twice. | Drafts and the outbox in `session/studio.ts` | `screens.test.ts` |
| **Player** | paused, playing, with one player that takes the shortcuts | play, pause, seek, another one plays, leaves the page | Two videos that play at once. | `video-player.tsx`, and `player` in `ui.ts` | `screens.test.ts` |

A random test uses the same order each time, so a failure is never luck. Try another order with `SEED=123 bun test <file>`.

## Add an agent

1. Add a folder in `apps/server/src/agents` with an `AgentProvider`. The interface is in `agents/provider.ts`.
2. List it in `agents/registry.ts`.
3. Add its program to `os/resolver.ts`, and its logo to `apps/web/src/components/logos.tsx`.
4. Run the provider suite against it, as `claude.live.ts` and `codex.live.ts` do in `apps/server/test`.

Nothing else changes. The models, effort levels, install and sign-in in the app come from the provider. `boundaries.test.ts` fails if code outside the folder uses the agent's SDK or messages.

`agents/agents.ts` owns the state of each agent, and the install or sign-in that goes on. The agent's own program keeps the sign-in. Chat Studio never reads or saves it.

Chat Studio runs `codex app-server` for each chat with Codex, and `agents/mcp.ts` gives it the tools. This is how each part maps to an agent:

| Chat Studio | Claude Agent SDK | Codex app server |
| --- | --- | --- |
| `start`, `resume` | `query`, with `resume` | `thread/start`, `thread/resume` |
| `send` | a message in the input stream | `turn/start` |
| `steer` | a message in the input stream | `turn/steer`, or `turn/start` if the turn just ended |
| `interrupt` | `interrupt()` | `turn/interrupt` |
| `tools` | an MCP server in the process | an MCP server on `127.0.0.1`, with a secret for each chat |
| `authorize` | a `PreToolUse` hook | `item/commandExecution/requestApproval`, `item/fileChange/requestApproval` |
| `words`, `said` | text events and messages | `item/agentMessage/delta`, `item/completed` |
| `tool.started`, `tool.ended` | tool use and tool result | `item/started`, `item/completed` |
| `turn.ended` | the result message, when nothing is unread | `turn/completed` |
| `models` and effort levels | `supportedModels()` | `model/list`, with `supportedReasoningEfforts` |
| `check` | `claude auth status` | `account/read` |
| `signIn` | `claude auth login` | `account/login/start` |

Two things make Codex ask before every command, so that `authorize` always decides:

- The project is untrusted, for that chat only. Otherwise Codex saves its trust in the person's settings, and starts the MCP servers that the project names.
- A rule that the person saved in `~/.codex/rules` would skip the question. `codex/home.ts` then gives Codex a home with links to everything except the rules.

`codex.test.ts` checks both with the real Codex and a model on this computer. It uses no plan.

### The Claude Agent SDK is inside the package

`bun run package` bundles the SDK's `/core` entry. The SDK is a dev dependency, so npm never installs its own copy of Claude Code. Import only `/core`: with the normal entry next to it, the SDK would load twice.

When you update the SDK:

1. Raise the exact version in `apps/server/package.json`, and run `bun install`.
2. Read its changelog, its license, and the versions of `zod` and `@modelcontextprotocol/sdk` that it needs.
3. Run `bun run check` and `bun run test:live`.
4. Run `bun run package`, install the file in an empty folder, and make a video with it.

## Updates

`updates/updates.ts` asks GitHub for the releases, and not npm. The release workflow publishes a release only after its version is on npm, so a release that is public can be installed. `updates/notes.ts` turns its notes into short plain text. The page never shows Markdown or HTML from the internet.

Only the package looks for updates. A checkout never does.

## Processes

- Every process has a note in the instance's `processes` folder, with its id and start time. A stop ends all of them.
- After a crash, the next start ends what is left. It first checks that a process id still belongs to the same process.
- Everything we start has `CHAT_STUDIO_OWNER` in its environment, and its children inherit it. That is how the next start finds a child that left its parent. `ps -E` reads it on a Mac, and `/proc` on Linux.
- `os/resolver.ts` finds every program from outside, and `helpFor` says how to get one on this system.
- `os/system.ts` does what the operating system does, such as opening a folder or keeping a key. `mac.ts`, `linux.ts` and `wsl.ts` each do it for one system. WSL is Linux, with the browser, file manager and folder dialog of Windows.
- Text from a person goes to those programs as an argument, a variable or stdin. It is never part of a script.
- Any program can run the server as a child:

```sh
bun apps/server/src/main.ts --json --with-parent --port 0 --data /path/to/data
```

It prints one line of JSON when it is ready, and stops on `SIGTERM` or when its parent ends.

## Checks

| Command | What it does |
| --- | --- |
| `bun run check` | Types, lint, format and generated pages. CI runs this, and so does each push |
| `bun run test:quick` | The tests that make no video, in about 30 seconds |
| `bun run test:film` | The tests that record and draw videos, in `*.film.ts`. The first one measures late pictures, so it runs alone. |
| `bun run test` | Both |
| `bun run test:live` | The provider suite against your own Claude. It uses your plan. |
| `bun run test:performance` | The budgets in [performance](./performance.md) |
| `bun run site && bun run site:check` | Builds the site and docs, then checks links, console, accessibility, search and the 404 page |
| `bun run docs:pages` | Writes the shortcut and command pages from the code |
| `bun run media` | Makes every picture and video of the site and docs again, from the real app |
