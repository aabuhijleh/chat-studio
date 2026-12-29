# Experiments

Each choice here was made from a measurement. The scripts are in `experiments/`, so you can run them again. Numbers are from one Mac with 18 cores, 48 GB of memory, Chrome 159 and Bun 1.5.0.

## Capture method and frame rate

Script: `experiments/capture.ts`. The page draws a frame counter as a bar code, so each captured picture says which frame it holds.

| Method | Frames per second | Size | Frames skipped in 3 s | Size of a frame |
| --- | --- | --- | --- | --- |
| Screenshot loop, emulated 2x | 30 | 1280×800 | 91 | 411 KB |
| Screencast, emulated 2x | 60 | 1280×800 | 0 | 411 KB |
| **Screencast, real 2x, JPEG 90** | **60** | **2560×1426** | **0** | 907 KB |
| Screencast, real 2x, JPEG 80 | 60 | 2560×1426 | 0 | 716 KB |
| Screencast, real 2x, PNG | 60 | 2560×1426 | 0 | 820 KB |
| Screencast, real 2x, three windows at once | 57 | 2560×1426 | 10 | 907 KB |

**Choice:** the Chrome screencast, with the whole browser started at 2x.

- An emulated 2x scale does not make the screencast sharper. Only `--force-device-scale-factor=2` does.
- The screencast sends a frame only when the page changes, so a still page costs nothing.
- The test page is full of text and changes on every frame. A real app makes far less footage.

## Render method

Script: `experiments/render.ts`. Each way draws the same 1920×1080 scene with two window pictures.

| Method | Frames per second |
| --- | --- |
| Page screenshots, 1 tab | 53 |
| Page screenshots, 4 tabs in one browser | 73 |
| Page screenshots, 3 tabs in each of 2 browsers | 117 |
| **Page screenshots, 3 tabs in each of 3 browsers** | **171** |
| Canvas and WebCodecs, 1 tab | 46 |
| Canvas and WebCodecs, 3 tabs | 122 |

**Choice:** draw each frame as a web page and take a screenshot, spread over three browsers.

- One browser process is the limit, not the number of tabs.
- The same page also draws the previews in settings and the animations made from scratch. A canvas would need a second way of drawing.

## Preview transport

Script: `experiments/transport.ts`. Time from the page painting a frame to the app having decoded it.

| Method | Frames per second | Median | 95th percentile |
| --- | --- | --- | --- |
| **Binary WebSocket** | 60 | 33 ms | 35 ms |
| Server-sent events, base64 | 60 | 33 ms | 36 ms |

**Choice:** a binary WebSocket. Speed is the same. The WebSocket sends a third less data, and carries clicks and keys back when you take control. A viewer that is busy skips frames and does not fall behind.

## Storage

Script: `experiments/storage.ts`. 5,000 chats, one of them with 5,000 items.

| Task | SQLite | One log file per chat |
| --- | --- | --- |
| Add one event | 0.02 ms | 0.07 ms |
| Open and list 5,000 chats | 3.8 ms | 287 ms |
| Read a 5,000-item chat | 1.1 ms | 0.9 ms |

**Choice:** SQLite in write-ahead mode. A writer that was killed had saved 34,991 events, and the file held all 34,991.

## Virtual lists

The same tests with and without them are in [performance.md](./performance.md). With all 5,000 rows on the page, it loads 12 times slower and scrolling stutters. **Choice:** `@tanstack/react-virtual` for the sidebar and the chat.

## Packing footage

One window of a one-minute take of a large real app, 2,536 pictures of 2560×1600, was 1,072 MB of JPEG.

| Way | Size | Time | Similarity |
| --- | --- | --- | --- |
| **H.264, quality 12** | 43 MB | 9.3 s | 0.9986 |
| H.264 with full color, quality 16 | 34 MB | 10.2 s | 0.9972 |
| HEVC in hardware | 31 MB | 18.5 s | 0.9983 |

**Choice:** H.264 at quality 12, once the chat is quiet.

## Local addresses

Script: `experiments/addresses.ts`.

| | Name and port | portless |
| --- | --- | --- |
| Address | `http://chat-studio.localhost:4310` | `https://chat-studio.localhost` |
| Setup | None | Install it, start its proxy, trust its certificate |
| HTTPS | No, but the browser treats it as secure | Yes |
| WebSocket, 200 KB there and back | 0.9 ms | 1.5 ms |
| Left running | Nothing | A proxy that serves every project |

**Choice:** a name and a free port always work, so Chat Studio starts there. If a portless proxy already runs, Chat Studio also adds its name to it, and removes the name when it stops. Chat Studio never starts or stops the proxy.

## Stopping writes to other computers

Script: `experiments/guard.ts`. A page sends a POST to another host name in five ways. Three runs gave the same result.

| Guard | Page | Frame of another site | Beacon | Worker | Form that opens a window |
| --- | --- | --- | --- | --- | --- |
| None | arrives | arrives | arrives | arrives | arrives |
| `Fetch` on each window | stopped | arrives | stopped | stopped | arrives |
| **`Fetch` on the whole browser** | stopped | stopped | stopped | stopped | stopped |
| Playwright's `context.route` | stopped | stopped | stopped | stopped | stopped |

**Choice:** one `Fetch` guard on the whole browser, set before the first window opens. If it cannot be set, the browser closes. Playwright's own way also works, but its documentation says that it turns off the browser's cache.

## Finding processes after a crash

Script: `experiments/processes.ts`. A shell starts two detached processes and leaves.

- An environment variable on the parent finds the detached Bun process in 35 ms. It does not find `/bin/sleep`, because macOS hides the environment of its own programs.

**Choice:** a saved list of started processes, with their start time and process group, plus the environment variable for detached children.
