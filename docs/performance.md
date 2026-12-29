# Performance

`bun run test:performance` checks every number below against the production build, with 5,000 chats, one of them with 5,000 items. It fails when a budget is broken. The budgets are in `apps/server/test/performance.live.ts`.

Measured on one Mac with 18 cores, 48 GB of memory and Chrome 159. “Before” is the same build without virtual lists.

| | Budget | Now | Before |
| --- | --- | --- | --- |
| Server is ready | 1,000 ms | 269 ms | 271 ms |
| Page shows 5,000 chats | 1,000 ms | 82 ms | 966 ms |
| Chat with 5,000 items opens | 400 ms | 59 ms | failed |
| A typed letter is on screen, 95th percentile | 34 ms | 15 ms | 25 ms |
| Late frames while scrolling the sidebar | 5% | 0% | 12.6% |
| Late frames while scrolling the long chat | 5% | 0% | failed |
| Rows on the page, of 5,000 | 60 | 16 | 5,000 |
| Other rows changed by one chat's news | 0 | 0 | 0 |
| Live picture arrives, 95th percentile | 100 ms | 38 ms | 38 ms |
| Time to draw one second of 1080p video at 60 frames | 0.6 s | 0.27 s | not affected |
| Idle server, share of one processor | 1% | 0.8% | failed |
| Idle page, share of one processor | 2% | 0.1% | 3.4% |
| Idle server memory | 350 MB | 262 MB | failed |
| Memory of the page | 120 MB | 13 MB | failed |

“Failed” means that the page did not get far enough to measure it.

## What keeps it fast

- The sidebar and the chat keep only the rows in view on the page. Sidebar rows have a height that follows from what they show, so nothing is measured while you scroll.
- Each row listens to its own chat. News about one chat draws one row.
- The server films only the windows that a page shows. A page that is still drawing a picture gets only the newest one next.
- Browsers and agents start when a chat needs them, and close after ten quiet minutes. The three drawing browsers close after 20 seconds.
- Shots that did not change are used again. A small change to a long video takes seconds.
- Raw footage is packed when a chat is quiet. One minute of a busy app shrinks from 1.1 GB to 43 MB.
