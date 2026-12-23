# 0004 — The history can live in PostgreSQL

- Status: accepted (2026-12-23)
- Amends [0003](0003-history-with-bolha-sign-in.md): SQLite stays the default; its "one replica"
  no longer holds when `ZONAS_DB_HOST` is set.

## Context

SQLite on one volume means one replica: every update and every node that stops takes the site down.

## Decision

- **`ZONAS_DB_*` turns PostgreSQL on.** The same statements run on both databases (`dbkit.Rebind`),
  and CI runs the history tests on both. What is stored, and every `owner = ?`, is unchanged.
- **One import, all or nothing.** On the first start `ZONAS_DATA/zonas.db`, if there, is copied in one
  transaction with its ids (links and bookmarks keep working), read back and compared row by row
  before the commit. The table `imported` keeps it from running twice. It never writes over reports
  that exist, and only reads the file: it is the way back.
- **Ended sessions live there too** (goweb decision 0021), or signing out at one replica would leave
  the session open at the other.
- **The ceiling of 300 reports** holds across replicas with a lock per person, inside the transaction.
- **`/readyz` does not check PostgreSQL.** It is shared: if it stops, every replica would leave at once
  and take the tool with it, and the tool works without the history. `/metrics` says it is down
  (`app_health_status{check="database"}`), people are shown as signed out, saving says it failed.

## Consequences

- **The first start with PostgreSQL must be alone**, with the old version stopped: a report saved on
  the old one after the copy would stay behind.
- Going back to SQLite brings the history as it was on the day of the import.
- Up to 7 connections per replica (3 for the history, 4 for the sessions): count them in
  `max_connections`.
- The app does not start while PostgreSQL is down; one already running keeps serving the tool.
- The database now holds health data: a role of its own, and it goes in the backup.
