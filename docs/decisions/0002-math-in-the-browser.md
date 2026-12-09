# 0002 — The race files and the arithmetic stay in the browser

- Status: accepted (2026-12-09)

## Context

A race file carries a GPS trace (where someone lives and runs) and heart rate. The tool only
needs a handful of numbers from it.

## Decision

The page reads the file in the browser (`assets/zonas-track.js`) and does every calculation there
(`assets/zonas-calc.js`). The Go server only serves the page and its assets; it has no upload
endpoint and never sees a file or a result. The arithmetic is a plain ES module with no DOM, tested
with `node --test test/` in its own CI job, against answers checked by hand (the reference race in
`test/calc.test.mjs`).

## Consequences

- Nothing to store, nothing to leak; the page makes no requests to other hosts (`connect-src` is at most `'self'`, which the bolha-bar menu needs).
- Changing the method means changing `zonas-calc.js` and its tests; the Go tests do not cover it.
- No FIT support for now (binary format, would need a parser in the browser).
