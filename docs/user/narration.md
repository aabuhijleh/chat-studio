---
description: Let a voice speak over your videos, through OpenRouter.
---

# Narration

A voice can speak over your videos. The agent writes the script, and a shot lasts at least as long as what is said over it.

Speech comes from [OpenRouter](https://openrouter.ai), which charges your account for it.

## Turn it on

1. Make a key at OpenRouter.
2. Open **Settings**, then **Voice**. Paste the key and choose **Save**.
3. Turn on **Narrate videos**.
4. Choose a voice model, a voice and a speed. The list comes from OpenRouter.

New videos are narrated from then on.

## Where the key is

| System | Place |
| --- | --- |
| macOS | The Keychain |
| Linux and WSL, when `secret-tool` is installed and the keyring works | Your keyring |
| Linux and WSL, in all other cases | The file `~/.local/share/chat-studio/keys/openrouter`. Only you can read it. |

To remove the key, use the same page in **Settings**.

## Change what is said

Say it in the chat:

> In the second step, say "one drag" instead.

> Make this video again without the voice.

A sentence that did not change is not sent again, so you do not pay for it twice.

## What is sent

Only the words to speak, the voice and the speed go to OpenRouter. Pictures and footage stay on your computer.
