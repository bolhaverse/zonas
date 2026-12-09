# 0003 — A history of saved reports, signed in through id.bolha.us

- Status: accepted (2026-12-09)
- Amends [0002](0002-math-in-the-browser.md): the files and the arithmetic still stay in the
  browser; the numbers of a report go to the server when, and only when, someone saves it.

## Context

People asked to keep their reports and see their threshold change over time. That needs the
server to keep something, tied to a person, and heart rate is health data (LGPD art. 11).

## Decision

- **Sign-in** through id.bolha.us (OIDC) with `open/gcn/goweb/auth`, from the YAML file
  `ZONAS_AUTH_CONFIG`: one `oidc` provider, `sign_in_without_role: true` (any account the id lets
  in; the id already refuses suspended, unapproved and unconfirmed accounts). Rows are keyed by
  `User.Key()`, the provider id plus the OIDC `sub`. id.bolha.us sets `sub` to the bolha.us account id, not the @ (its README: "the @ can change, the id can't"), so a rename keeps the history. Without
  `ZONAS_AUTH_CONFIG` the app runs as before, with no sign-in and no history.
- **The tool stays open.** Only saving and the history need a session. Saving while signed out
  keeps the races in the tab (`sessionStorage`), goes to `/login?next=/save` and brings them
  back; the save itself is a second, explicit click. A refused save (bad numbers, expired session, server error) also goes back to `/save` with the races and a notice, never to an error page: the races exist only in the tab.
- **What is stored**, on an explicit "save" only: each race's name, date, distance, time, climb,
  steady heart rate and flags, and the result the page showed (`report.go`). Never the file or
  the track: the server decodes with `DisallowUnknownFields`, checks every number against wide
  plausible ranges, cleans the names and re-encodes, so nothing else can ride along. It does not
  recompute; a person can only mislead their own history.
- **Storage**: SQLite (`goweb/sqlitekit`, WAL) at `ZONAS_DATA/zonas.db`, one table `reports`.
  Every query has `owner = ?`; someone else's report is a 404, the same as one that does not
  exist (`TestHistoryIsPrivate`). Limits: 20 races per report, 64 KiB per report, 300 reports per
  account.
- **Deleting**: one report, or everything (with a confirmation page). Both are real `DELETE`s.
- Forms, not `fetch`: the save is a POST with the report in a hidden field and goweb's CSRF
  token, so the CSP keeps `default-src 'none'` with no `connect-src`.
- Each report carries `method` (`methodVersion`); a report saved with an older method says so
  when reopened, and the page recomputes it with today's.

## Consequences

- The app now holds personal health data: one replica, a volume, a backup of the SQLite file,
  and the page says what is kept and how to delete it.
- id.bolha.us needs a client `zonas` (redirect `https://zonas.bolha.tools/auth/callback`).
- The history is only as good as the numbers the page sent; that is fine for a personal log.
- Decided by Guto (2026-12-09): a suspended account reaches nothing. id.bolha.us refuses its
  sign-in, so its reports stay stored but unreachable; a session already open lasts at most its
  4 hours, which is accepted.
