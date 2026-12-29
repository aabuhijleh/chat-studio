---
description: What Chat Studio needs, and how to start it for the first time.
---

# Install

Chat Studio runs on macOS, on Linux, and on Windows through WSL 2.

## What you need

First install [Homebrew](https://brew.sh). It installs Bun and ffmpeg, and its commands are the same on macOS, Linux and WSL.

| | Why | How to get it |
| --- | --- | --- |
| [Bun](https://bun.com) 1.5 or later | Runs Chat Studio | `brew install oven-sh/bun/bun` |
| Google Chrome | Opens and records your app | macOS: `brew install --cask google-chrome`<br>Linux and WSL: the `.deb` or `.rpm` package from [google.com/chrome](https://www.google.com/chrome/) |
| ffmpeg | Writes the video files | `brew install ffmpeg` |
| [Claude Code](https://claude.com/product/claude-code) or [Codex](https://openai.com/codex/) | The agent that does the work | Claude Code: `curl -fsSL https://claude.ai/install.sh \| bash`<br>Codex: `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` |

You need only one agent. The welcome page can install it and sign you in, so you can leave it for later. These are the official installers. Claude Code then updates itself. To update Codex, run its installer again.

Chat Studio uses the plan or key that you are signed in with. It does not sell or meter anything itself.

### On Windows

1. Install [WSL 2](https://learn.microsoft.com/windows/wsl/install), and open its Linux terminal.
2. Run every command of this guide in that terminal.
3. Install Chrome for Linux inside WSL. Chat Studio cannot use the Chrome in Windows.
4. Keep your project in the Linux file system, such as in `~/projects`. Files under `/mnt/c` are slow.

Chat Studio opens in your Windows browser. WSL support is new, and we have not tested it on a Windows computer yet.

### More for Linux

These programs are optional. Install them with the package manager of your system.

| Program | What it adds |
| --- | --- |
| `zenity` or `kdialog` | A dialog to choose the folder for your videos. Without it, you type the path. |
| `secret-tool` | Keeps the [narration](./narration.md) key in your keyring. Without it, the key is in a private file. |

## Install it

```sh
bun add -g chat-studio
```

With npm, the command is `npm install -g chat-studio`. Chat Studio needs Bun in both cases.

## Start it

```sh
chat-studio open
```

This starts Chat Studio in the background and opens it in your browser. The address is `http://chat-studio.localhost:4310`. If that port is taken, Chat Studio uses the next free one and prints it. If you already run a [portless](https://github.com/vercel-labs/portless) proxy, the address is `https://chat-studio.localhost`, and the one with the port still works.

The first start shows a welcome page:

1. Choose **Set up** next to Claude or Codex. The page installs the agent if it is missing, and signs you in.
2. Look under **Programs**. The page says how to get Chrome or ffmpeg if one is missing.
3. Choose **Start**.

To see this page again, open **Settings**, then **Agent**.

## Start it at login

Chat Studio can start in the background when you sign in to your computer. This is off until you turn it on.

Open **Settings**, then **What is running**, and turn on **Start at login**. You can also use the command:

```sh
chat-studio login on
chat-studio login off
```

- **macOS** also shows it in System Settings, under **General**, **Login Items & Extensions**. You can turn it off there too.
- **Linux** needs systemd. Chat Studio adds a service for your user, and does not need `sudo`.
- **WSL** starts it when WSL starts, not when you sign in to Windows. It needs [systemd in WSL](https://learn.microsoft.com/windows/wsl/systemd).

Turn it off before you uninstall Chat Studio.

## Update it

When there is a new version, an arrow appears next to **Settings** in the sidebar. Choose it to see what is new, and to copy the command for your computer. **Later** hides the arrow until the next version.

To check at any time, open **Settings**, then **What is running**. **Look for updates** turns the daily check off.

You can also update without the arrow:

```sh
bun add -g chat-studio@latest
chat-studio open
```

With npm, the first command is `npm install -g chat-studio@latest`. Your chats, videos and settings stay.

`chat-studio open` restarts Chat Studio with the new version. If an agent is working, the old version stays until you run it again. `chat-studio --version` says which version you have. An open page loads again by itself.

## Let your agent use it

Chat Studio has a skill for Claude Code, Codex and other agents. With it, they can find your videos, start a chat, and explain a failed session.

```sh
bunx skills add aabuhijleh/chat-studio --skill chat-studio --global
```

`--global` installs it for all your projects. To update it, run `bunx skills update chat-studio --global`.

## Stop it

```sh
chat-studio stop
```

This also stops the browsers, the agents, and any app that an agent started. An app that was already running stays as it is.

## Check that it works

Open **Settings**, then **Agent**. Your agent should say **Ready**. If it does not, the page says what to do.

Next: [your first video](./first-video.md).
