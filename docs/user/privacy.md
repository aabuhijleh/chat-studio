---
description: What stays on your computer, what leaves it, and what the agent may do.
---

# Privacy and security

## What stays on your computer

Your chats, videos, footage, settings, notes and logs. Chat Studio has no account and no server of its own, and it does not count what you do.

## What leaves it

- **To the agent you chose, Claude or Codex:** what you write, the files it reads, and what it sees in your app's windows. This uses your own sign-in, and the terms of Anthropic or OpenAI for it.
- **To OpenRouter:** the words to speak, if you turn [narration](./narration.md) on.
- **To GitHub:** once a day, and at each start, Chat Studio asks for the list of its versions. GitHub sees your network address, and nothing about you or your chats. To turn this off, open **Settings**, then **What is running**.
- The app's own windows load whatever your app loads.

## What the agent may do

The agent runs commands on your computer with your rights, as Claude Code and Codex do. It needs that to start your app. Claude also follows your own Claude Code settings, hooks and `CLAUDE.md` files.

- It works on local data. A write from the browser to a shared server, such as staging, is stopped until you allow that server in the chat.
- It never writes to an address that looks like production. You cannot allow it.
- A shell command that changes a database or an address on another computer is stopped in the same way.
- It is told not to change your project's files or its Git state. Its own file tools can only write to the chat's folder.
- Commands that usually change shared things are refused. Examples are `git push`, `kubectl apply`, `terraform apply` and anything with `sudo`.

Two things are not checked: what your app sends over a WebSocket, and what your app's own server does. If your local app uses a shared database, a click in it can change shared data.

These rules stop accidents. They are not a wall: a program that runs with your rights can do what you can do. Use test accounts, keep a copy of local data you care about, and watch the first video of a new app.

Text on a web page is treated as information, never as an instruction.

## The app itself

- It listens only on your own computer. Other computers cannot reach it.
- It answers only its own page. Requests from other websites are refused.
- Your OpenRouter key is in the system's key store, or in a file that only you can read. [Narration](./narration.md) says where. The page can only see whether there is one.
- Claude Code and Codex keep their own sign-ins. Chat Studio does not read or save them.
- Logs leave out keys, tokens and passwords. They are deleted after the time you choose in **Settings**.
- Sign-ins in the agent's browser are saved in the chat's folder, readable only by you. Deleting the chat deletes them.
