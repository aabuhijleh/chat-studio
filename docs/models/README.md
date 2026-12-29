# Models

Two parts of Chat Studio have several actors that move at their own pace. TLA+ checks every order in which they can act.

| Model | What it covers | Rules |
| --- | --- | --- |
| `ChatRun` | You, the server and the agent in one chat: send, steer, pause, take control, stop | Every message is read. A stop never cuts off the next run. Nothing moves while you hold it. |
| `StorageMove` | Moving all videos to another folder, with a crash or a failure at any moment | The folder in use always holds every video, complete. Older videos in the new folder are kept. |

`ChatRun.cfg` and `StorageMove.cfg` are the design as built. They have no errors. Each other configuration leaves one rule out, and the checker must then find the bug.

The first version of the code had every one of these bugs. `apps/server/test/races.test.ts` replays each path against the real code.

| Configuration | The bug it finds |
| --- | --- |
| `ChatRun-without-unsent` | A message that was still being prepared when the agent finished was never read. |
| `ChatRun-without-session` | A message right after Stop went to the session that was being stopped. |
| `ChatRun-without-idle` | The run ended although a new message had just arrived. |
| `StorageMove-first-version` | When the old folder could not be emptied, the undo deleted the new copies too. |
| `StorageMove-without-join` | When the new folder already held older videos of a chat, the move replaced them. |

To run one, you need Java and `tla2tools.jar` from the TLA+ project:

```sh
cd docs/models
java -cp /path/to/tla2tools.jar tlc2.TLC -config ChatRun.cfg ChatRun.tla
```

The models leave out how long things take, more than one chat at a time, and what the agent says.
