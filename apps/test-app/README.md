# Test app

A small app with two windows, for testing Chat Studio. It keeps a log of everything that happens in it, in its own words and with its own clock. Tests compare that log with what the agent says it did, and with the clicks in the finished video.

- `bun src/server.ts --port 4700` starts it.
- `GET /log` returns the log. `POST /reset` empties the data and the log.
- `GET /data` returns the invoices.
