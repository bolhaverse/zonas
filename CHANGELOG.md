# Changelog

All notable changes to zonas. Versions follow [SemVer](https://semver.org/); images are
published as `registry.gutocarvalho.net/images/zonas:<version>-<build>`.

## 0.6.0 — 2026-12-25

- The home page now shows two pictures of what you get, the lactate curve and your threshold pace, from made-up races, with a link to all the screenshots. They give way to your own numbers when you add a race.
- On the lactate curve, the labels of races run at similar paces no longer sit on top of each other.

## 0.5.0 — 2026-12-23

- The history can live in PostgreSQL (`ZONAS_DB_HOST` and the other `ZONAS_DB_*`), so more than one copy of the app can run and an update or a machine that stops no longer takes the site down. Without them it stays on SQLite, as before.
- On the first start with PostgreSQL the saved reports are copied from the SQLite file, compared one by one, and keep their links. The file is not changed.
- With PostgreSQL, signing out holds on every copy of the app at once.

## 0.4.0 — 2026-12-22

- `/livez` and `/readyz`, for Kubernetes: the first says the process answers, the second that it can take requests (its database answers and it is not stopping). `/healthz` stays as it was.
- A stop or an update no longer cuts the requests in progress.
- `/metrics` for Prometheus, on a port of its own: `ZONAS_METRICS_LISTEN` (e.g. `:9090`), off by default.
- The log is one JSON object per line, plain text on a terminal.

## 0.3.1 — 2026-12-22

- Signing out now ends the session on the server too: a copied cookie stops working.
- The shared sign-in module and the libraries are current (goweb 0.35.0), with their security fixes. Go 1.27.

## 0.3.0 — 2026-12-10

- New "Screenshots" page in the top menu: what the tool looks like filled in, with five made-up races from a year of running, in your language and in your device's light or dark theme.

## 0.2.1 — 2026-12-10

- A race file that claims an impossible distance or far too many points is now refused at once, and long stops no longer slow the analysis down: before, such a file could freeze the page of whoever opened it.

## 0.2.0 — 2026-12-09

- FIT files are accepted too, the format watches save (Garmin, Coros, Suunto, Wahoo and others), besides GPX and TCX. Like the others, a FIT file is read in your browser and never sent to the server; files from another sport (cycling, swimming...) are refused.

## 0.1.1 — 2026-12-09

- "How it works" is now a box like the others on the page, with the text across its full width; the sources and credit follow in their own box.

## 0.1.0 — 2026-12-09

- First version. Drop one or more race files (GPX or TCX) and get your two training boundaries, LT1 and LT2, as flat-ground pace and heart rate, each with the band where it most likely sits.
- Each race is corrected for its hills, can be edited (distance, finish time, trail, use or not) and shows its own threshold; the best race of up to 100 minutes sets the zones.
- A simulated lactate curve through your two boundaries, three training zones with heart rate and pace, threshold interval paces from 1 to 10 minutes, and the same boundaries on the 3-zone and Norwegian 5-zone scales.
- Pace in min/km or min/mi; Portuguese and English.
- Export your zones as a picture (PNG) or a one-page PDF, made in your browser in the page's current theme; only the numbers go in, never a race name, date or place.
- Post to Mastodon: type your instance and the post opens there with the text ready (you still review and publish it). The link cannot carry the picture, so you attach the PNG yourself; a button copies a description (ALT) for it. On phones you can share the picture and the text together.
- Sources and credit sit in a box at reading size.
- History: sign in with your bolha account (id.bolha.us) to save a report, see your saved reports with LT1 and LT2 over time (on the day of the race that set them), reopen one, delete one or everything. Only numbers are kept, never the file or the GPS track; the page says exactly what. Using the tool needs no account.
- Files are read in your browser and never sent to the server.
- Inspired by Göran Winblad's Zone Finder (goranwinblad.se/zonefinder).
