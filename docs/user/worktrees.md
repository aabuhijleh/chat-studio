---
description: Record a branch from its own Git worktree.
---

# Worktrees

If your project uses Git worktrees, each chat works in one of them. The agent reads, starts and records only that one, at its own address.

## Choose a worktree

- A new chat uses the main checkout. If the path you mention is inside another worktree, it uses that one.
- To pick another, use the branch menu under the message box. It appears when the project has more than one worktree.
- To change it later, use the branch menu at the top of the chat. Do this while the agent rests. It closes the chat's windows, because they show the other branch.

Worktrees of one repository count as one project. The sidebar shows the branch when it is not the main checkout.

## When something is wrong

| What happened | What you see |
| --- | --- |
| The worktree was moved | The chat says where its branch is now. Choose it in the branch menu. |
| The worktree was deleted | The chat says so. Choose another one. |
| No branch is checked out | The menu shows the commit instead. Everything else works. |
| Its app is already running | The agent uses it, and leaves it running afterwards. |

## Several copies of Chat Studio

If you work on Chat Studio itself, each of its worktrees runs on its own, with its own address, chats and settings. See [the command line](./cli.md).
