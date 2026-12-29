---
description: From an empty chat to a finished video of your app.
---

# Your first video

Set up an agent first. The welcome page does that at the first start, and [Install](./install.md) says more.

You need a web app that you can run on your own computer. If you do not have one at hand, get the source code of Chat Studio, which has a small sample app in `apps/test-app`:

```sh
git clone https://github.com/aabuhijleh/chat-studio.git ~/chat-studio
```

## Ask

1. Open Chat Studio and choose **New chat**.
2. Type `@` and the path to your project. A list helps you find it. <kbd>Tab</kbd> goes into a folder, and <kbd>Enter</kbd> takes it.
3. Say what the video should show, in the order it should happen.
4. Press <kbd>Enter</kbd>.

For the sample app, you can write:

> In @~/chat-studio/apps/test-app, add an invoice, then send them all. Two steps is enough.

![A new chat with a request](./images/new.webp)

## Watch

The agent shows its plan and works through it. On the right you see the app's own windows, live.

![The agent rehearses, and its windows are live beside the chat](./images/live.webp)

- It reads your project to learn how to start the app and sign in.
- It rehearses the flow once.
- It puts your local data back as it was.
- It records a clean take, at a calm pace.

A short video of a small app takes about a minute. A long flow in a large app can take ten.

You do not have to wait. Close the page if you like: the agent keeps working, and the chat moves to **Your turn** when it needs you.

## Change something

The video plays in the chat. To change one moment:

1. Pause the video at that moment.
2. Choose **Change this moment**, or press <kbd>C</kbd>.
3. Say what to change, such as "zoom in on the button here".

The new version appears below. Only the part you named is made again.

## Keep it

Choose **Download** under the video. The folder button next to it shows the file in your file manager.
