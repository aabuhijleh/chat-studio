---
description: What to do when something does not work.
---

# Fixing problems

## The agent is not ready

Open **Settings**, then **Agent**. The page says what is missing. The welcome page, which you open there, can fix the first two.

- **Claude Code or Codex was not found.** Choose **Set up**. You can also run the installer yourself. [Install](./install.md) has the commands.
- **Claude or Codex is signed out.** Choose **Set up**. You can also run `claude auth login` or `codex login` in a terminal.
- **Your plan has reached its limit.** Wait, or choose another model under the message box.

## Chrome was not found

- **On Linux:** install the `.deb` or `.rpm` package from [google.com/chrome](https://www.google.com/chrome/). Chromium also works.
- **In WSL:** install Chrome for Linux inside WSL. The Chrome in Windows does not work here.

## A program is installed in an unusual place

Set a variable with its path before you start Chat Studio, such as `CHAT_STUDIO_CHROME` or `CHAT_STUDIO_FFMPEG`.

## The page says that Chat Studio is not running

Start it with `chat-studio open`. The page connects again by itself. Nothing is lost: a chat that was working says so, with a **Carry on** button.

## It does not start

```sh
chat-studio logs --level warn
```

If it says that Chat Studio already runs, use `chat-studio status` to see where.

## Something is still running after a crash

```sh
chat-studio clean
```

This ends only programs that Chat Studio started. It never deletes a chat or a video. The next start does the same by itself.

## The agent cannot start my app

- Start the app yourself, and tell the agent its address. It uses an app that is already running.
- Write down how to start it in the project's README. The agent reads that first.

## The agent cannot sign in

Choose **Take control**, sign in yourself, and choose **Hand back**.

## The video shows something it should not

Say so in the chat, such as "hide the test banner" or "use the account called Demo". For something at one moment, point at it with **Change this moment**.

## The motion looks rough

Your computer was busy while it recorded. Close other heavy programs, and ask for the recording again. You can also choose 30 frames per second in **Settings**, under **Video**.

## A chat went wrong and I want to know why

Open **Settings**, then **Sessions and logs**, and open the chat. **Find what to improve** asks the agent to read its own past sessions.

In a terminal:

```sh
chat-studio chats show latest
```
