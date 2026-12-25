# AGENTS.md — zonas


## Commands

```sh
gofmt -l .                  # must print nothing
go vet ./...
go test -p 1 ./...          # what CI runs (no -race: CI builds with CGO_ENABLED=0)
node --test test/*.test.mjs  # the arithmetic (assets/zonas-calc.js), job test-js
go install golang.org/x/vuln/cmd/govulncheck@v1.9.0 && "$(go env GOPATH)/bin/govulncheck" ./...
~/storage/bin/sec-check .   # the CI security gates, locally
docker build --build-arg BUILD=local -t zonas:local .
```

Run it: `go run .` and open http://127.0.0.1:8080. Settings are ZONAS_* variables
(`.env.example`).

## Map

| File | What it holds |
|---|---|
| `main.go` | config from env (ZONAS_LISTEN, ZONAS_LANG, ZONAS_FAMILY, ZONAS_DATA, ZONAS_DB_*, sign-in via ZONAS_AUTH_CONFIG), `-healthcheck`, the HTTP server with its timeouts, JSON logs and the stop (goweb `logkit`, `probe`) |
| `ops.go`, `ops_test.go` | `/metrics`, `/livez`, `/readyz` (goweb decisions 0018, 0020): `/metrics` only on the ZONAS_METRICS_LISTEN listener, never on the app's port |
| `server.go` | routes, security headers, panic recovery, page rendering, error pages |
| `i18n.go` | every text in pt and en; language from `?lang=`, cookie, Accept-Language, ZONAS_LANG |
| `store.go` | the `reports` table, every query by owner; SQLite (goweb/sqlitekit) or PostgreSQL, the same statements (`s.q`) |
| `postgres.go`, `postgres_test.go` | `ZONAS_DB_*`, the PostgreSQL schema, the one-time import from SQLite ([ADR 0004](docs/decisions/0004-history-in-postgresql.md)). Tests need `GOWEB_TEST_POSTGRES` (a server they may create databases on); `GOWEB_TEST_BACKEND=postgres` runs the history tests there too |
| `report.go` | what a saved report may hold, strict decoding and range checks |
| `history.go` | `/history` pages: list, save, reopen, delete one, delete all; `/save` |
| `assets/zonas-history.js` | the history page: km/mi and the trend chart |
| `templates/screenshots.html`, `assets/shots/` | `/screenshots`: the tool filled in, per language and theme; the list and sizes are `shots` in `server.go` (`peek`: the two `home-*` pictures on the home page) |
| `scripts/screenshots/` | `run.sh` remakes `assets/shots/` from made-up races (`races.mjs`) through Chrome (`shoot.mjs`); run it after a visible change to the page |
| `version.go` | version `X.Y.Z-BUILD` from `VERSION` + CI build number; releases from `CHANGELOG.md` |
| `internal/relnotes/` | copy of open/gcn/relnotes (update with its `sync.sh`, never by hand) |
| `templates/` | `base.html` (head/foot), one file per page, `error.html` |
| `assets/` | `style.css` (copy from open/base/ui, never edited here); app CSS/JS beside it; nothing inline |
| `assets/zonas-calc.js` | the method: file → moving/flat time, VDOT, LT1/LT2, heart rate, intervals (no DOM) |
| `assets/zonas-track.js` | GPX/TCX → points, in the browser; `readRace` picks FIT or XML |
| `assets/zonas-fit.js` | FIT (binary) → the same points, no DOM, no dependencies |
| `test/fit.test.mjs` | the FIT reader against a synthetic file built in the test |
| `assets/zonas.js` | the page: race list, results, the curve, the export card, the Mastodon panel |
| `assets/zonas-share.js` | no DOM: Mastodon instance check and share link, the one-page PDF builder |
| `test/calc.test.mjs` | the method against known answers (`node --test`) |
| `test/share.test.mjs` | instance parsing, share link, PDF structure (`qpdf --check` when installed) |
| `VISUAL.md` | the visual standard (copy from open/base/ui) |
| `server_test.go` | tests for everything above |
| `.gitlab-ci.yml` | shared security stage + test job + image build on `main` |
| `Dockerfile`, `docker-compose.yml`, `.env.example` | how it runs |
| `docs/decisions/` | one short file per decision that is expensive to change (data model, sign-in, grants, storage) |

## Rules a change must keep

0. **Race files never leave the browser** ([ADR 0002](docs/decisions/0002-math-in-the-browser.md)): no upload endpoint, no request to another host (sharing is a link the visitor clicks: their Mastodon instance gets the text, never the file). A saved report holds numbers only, decoded strictly (`report.go`); every history query has the owner (`TestHistoryIsPrivate`); the tool itself never needs a session ([ADR 0003](docs/decisions/0003-history-with-bolha-sign-in.md)). Never commit a real race file (GPS + heart rate) as a fixture: use numbers or a synthetic track.

1. **Security headers on every response**, errors and assets included: strict CSP with no
   `unsafe-inline`, `nosniff`, `Referrer-Policy`, frame denial (`TestSecurityHeadersEverywhere`).
   Pages have no inline script, style or event handler (`TestPagesHaveNothingInline`). If a page
   needs more, loosen one directive and write why next to it.
2. **No internal detail on a page.** Database, upstream or file errors are logged; the visitor
   gets the translated error page with the status (`renderError`). Panics cost one request a 500
   (`TestPanicIsContained`).
3. **The healthcheck follows ZONAS_LISTEN** in every form (`:8080`, `0.0.0.0:9000`, `[::1]:7000`)
   (`TestHealthURL`). Never hardcode the port anywhere else.
4. **Timeouts and limits.** The server has read/write/idle timeouts and a header limit. Every
   handler's own work (outbound calls included) must finish well inside `WriteTimeout`. Every
   read from the network or a client has a size limit (`http.MaxBytesReader`, `io.LimitReader`).
   Outbound HTTP clients have a timeout.
5. **Both languages.** Every text exists in pt and en (`TestTextsInBothLanguages`); e-mails and
   messages the app sends too.
6. **Tests run in CI for real.** If a test needs PostgreSQL or Redis, add the service to the CI
   test job (template in `.gitlab-ci.yml`) and make the test refuse a database whose name does
   not end in `_test`. A test skipped in CI is a gap.
7. **Config only from env**, validated at start with a message that says what is expected.
   Secrets never in the repository, the image or the logs.
8. **Container**: static binary, distroless nonroot (65532), read-only root, no capabilities.
9. **The look is [VISUAL.md](VISUAL.md)**, from `open/base/ui`: `assets/style.css` and
   `VISUAL.md` are copies made by its `sync.sh` (never edit them here; app rules go in a second
   stylesheet) and its `check.sh` must pass. Light and dark, Ubuntu (from `assets/fonts/`, CSP `font-src 'self'`), header with the
   bubble, hero, cards, pills, the fixed footer, badges explained on the page. `ZONAS_FAMILY` (`bolha` yellow, `gcn` red) sets the accent;
   `new.sh` picks it from the path (`TestFamily`).
10. **Expensive decisions are written down** in `docs/decisions/` (see its README), in the same
    commit as the change. Read them before undoing something that looks odd.

## Releasing

- `VERSION` holds `X.Y.Z`; CI adds the build number (`X.Y.Z-BUILD`, shown in the footer and in
  `/release-notes.json`). A fix is a patch, a new feature or option a minor, a breaking change a
  major; docs, tests or CI alone need no bump.
- Every version needs its `CHANGELOG.md` entry (`TestChangelogHasVersion`). It is also the public
  `/release-notes` page, so write it for the people who use the app. Unreleased work can sit
  under `## Unreleased`.
- Images go to `registry.gutocarvalho.net/images/<app>` (never the project's own registry). Pin
  the immutable `X.Y.Z-BUILD` tag in deployments.
- Code, comments, commits and the README in English; the app's pages in pt and en. Keep commits
  small with a message that says why.

## Security checks

CI runs `go vet`, the `gofmt` check, the tests and govulncheck in the test job, and the shared
security stage from open/base/ci-templates: betterleaks, govulncheck and trivy block; gosec,
semgrep, hadolint, yamllint, shellcheck and poutine inform. Fix findings at the root; for a
false positive use a narrow `#nosec G### -- reason`, never a broader exception. Before a
release that touches sign-in, permissions, outbound requests or user content, also review it
by hand (`bolha-sec` modes 1+2): scanners don't see authorization.
