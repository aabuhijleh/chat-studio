<p align="center">
  <img src="./apps/docs/public/logo.svg" alt="" width="72" height="72">
</p>

<h1 align="center">Chat Studio</h1>

<p align="center">Ask for a video of your app in a chat. An agent learns the app, records it, and changes only the part you name.</p>

![A finished video in a chat, with the app's own window beside it](./docs/user/images/chat.webp)

## What you get

- **Videos of your real app.** The agent starts your project, rehearses in real browser windows, puts local data back, and records a clean take.
- **Small changes stay small.** "Zoom in there" cuts the same footage again. The other shots stay the same.
- **You can step in.** Watch the windows live, correct the agent, pause it, or take the mouse and hand it back.
- **Animations from scratch.** Describe one, and the agent draws every frame. No app is needed.
- **Your style.** Set the cursor, clicks, sound, captions and backdrop in settings, or ask for them in the chat.
- **A command line.** Everything also works from `chat-studio`, for people and for other agents.

Chat Studio runs on macOS, on Linux, and on Windows through WSL. It works with Claude or Codex, through your own sign-in.

## Install

You need [Bun](https://bun.com) 1.5 or later, Google Chrome and ffmpeg. [Install](./docs/user/install.md) says how to get each one on your system.

```sh
bun add -g chat-studio    # or: npm install -g chat-studio
chat-studio open
```

Chat Studio opens in your browser. At the first start, a welcome page helps you install Claude Code or Codex, and sign in.

### Update

```sh
bun add -g chat-studio@latest    # or: npm install -g chat-studio@latest
chat-studio open
```

`open` also restarts Chat Studio with the new version. If an agent is working, it waits until you run `open` again.

### Let your agent use Chat Studio

This skill teaches Claude Code, Codex and other agents the `chat-studio` command. It installs the skill for all your projects.

```sh
bunx skills add aabuhijleh/chat-studio --skill chat-studio --global
```

## Make your first video

1. Choose **New chat**.
2. Type `@` and the path to your project.
3. Say what the video should show, such as "Create an invoice, then mark it as paid", and press <kbd>Enter</kbd>.

Then reply with a change, such as "zoom in on the button". [Your first video](./docs/user/first-video.md) goes through each step.

To stop Chat Studio and everything it started, run `chat-studio stop`.

## Documentation

- [User docs](./docs/user/README.md): chatting, windows, style, narration, worktrees, storage, and fixing problems
- [Command line](./docs/user/cli.md) and [shortcuts](./docs/user/shortcuts.md)
- [Privacy and security](./docs/user/privacy.md): what stays on your computer, and what goes to the agent
- [Report a security problem](./SECURITY.md)

## Development

This part is for people who change Chat Studio itself.

```sh
git clone https://github.com/aabuhijleh/chat-studio.git
cd chat-studio
bun install
bun run dev         # the app, with its own data, updated as you edit
```

| Command | What it does |
| --- | --- |
| `bun run check` | Types, lint and format, in about a second |
| `bun run test:quick` | The tests that make no video |
| `bun run test` | All tests. They need Chrome and ffmpeg |
| `bun run chat-studio` | The command, from this folder |
| `bun run package` | The npm package, in `out` |
| `bun run docs:dev` | The user docs |
| `bun run site:dev` | The site |

Each Git worktree runs with its own address and data. [How Chat Studio is built](./docs/architecture.md) explains the code, the state machines, and how to add an agent.

### Send a change

- `bun install` adds the Git hooks. A commit formats and lints its files. A push runs `bun run check`.
- Titles follow [Conventional Commits](https://www.conventionalcommits.org), such as `feat: add a dark theme`. The title of your pull request becomes the commit on `main`.
- CI runs no tests, so run them yourself.

### Release a version

1. Merge pull requests as usual. A bot keeps one release pull request open, with the next version and its changes.
2. Merge the release pull request. GitHub Actions builds the package and sends it to the staging area of npm.
3. Approve the version on [npmjs.com](https://www.npmjs.com), under **Staged Packages**. The GitHub release follows within a day. To publish it at once, run `gh workflow run release.yml`.

A `fix:` raises the last number, and a `feat:` the middle one. Other types do not start a release.

A push to `main` that changes the site or the user docs deploys [chat-studio.aabuhijleh.com](https://chat-studio.aabuhijleh.com).

## License

[MIT](./LICENSE), for the code of Chat Studio. The npm package also contains other projects, such as the Claude Agent SDK. Its `THIRD_PARTY_NOTICES.md` has their licenses. The skills in `.agents/skills` keep their own licenses, in [.agents/licenses](./.agents/licenses).
