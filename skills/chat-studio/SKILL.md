---
name: chat-studio
description: Operate Chat Studio, the app that makes videos by chat, through its `chat-studio` command. Use to find a video or its raw footage, start or steer a video chat, change a setting, or explain why a session failed.
---

# Chat Studio

Run `chat-studio <command> --json`. It prints one JSON value on stdout, never waits for input, and says how it went by its exit code. `chat-studio --help` lists the commands. `chat-studio <command> --help` gives the flags and the exact shape of the JSON, so read that instead of guessing a field.

Check `command -v chat-studio` first. If it finds nothing, ask the person to install it with `bun add -g chat-studio`. In a checkout of Chat Studio itself, run `bun run chat-studio` instead.

## Which data you act on

The installed command acts on the **instance** `main`. Each worktree of the Chat Studio source code is another instance, with its own chats and settings, and `bun run chat-studio` there acts on it. Name another with `--instance`. When a chat you expect is missing, look at `chat-studio instances --json` before you conclude that it does not exist.

Reads work while the app is closed. Everything that changes something needs it running: exit code 4 means run `chat-studio open --no-browser` and try again.

## Find a video

`videos --json` lists the newest version of each, last made first. `project` is the app it shows. `file` is the finished MP4. `footage` holds the folders with the raw takes it was cut from, and `edit` the recipe that joins them. Add `--all` for older versions, or `--chat <id>` for one chat. Find the chat with `chats list --search "<words>" --json`: it searches titles and everything the person wrote.

## Explain a failed session

1. `chats show <id> --json`. Read `ended` first: `done` means the agent finished, and anything else is why it did not.
2. Read `problems`. Each has the step, what the app or tool answered in `what`, and the exact action in `detail`. Several in a row that end in success are one wrong turn that was corrected. The one that matters is the last before `ended`, or the one that repeats.
3. When `ended` names Chat Studio itself, or `problems` is empty, read `logs --chat <id> --level warn --json`.
4. Look for a later chat with the same request in `chats list`. If it worked, what changed in between is often the answer.

You are done when you can name the action that failed, what it met, and what should be different next time.

## Make or change a video

`chats new "<what the video should show>" --wait --json` starts one and returns when the agent is done or needs an answer. Mention the project as `@/path/to/project`. `chats send <id> "<message>" --wait --json` asks for a change, and answers an open question.

`turn` tells you who acts next: `yours` is finished, `question` waits for an answer.

## Change a setting

`settings --json` shows every key with its value. `settings set <key> <value>` changes one. A value that is not text is JSON: `settings set captions false`. For `look`, give only the parts that change.

## Delete

`chats delete <id> --yes` removes the chat, its videos and its footage for good. Use it only when the person named that chat.
