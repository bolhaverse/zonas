# zonas

Your running training zones from your own races: drop a race file (FIT, GPX or TCX) and get your
two boundaries, LT1 and LT2, as flat-ground pace and heart rate, with a guide to using them.
Meant for zonas.bolha.fit, part of [bolha.io](https://bolha.io).
Files are read in the browser and never uploaded.

Inspired by Göran Winblad's [Zone Finder](https://goranwinblad.se/zonefinder): same idea and
method (its published science plus the author's tuning of bands, heart-rate factors and interval
ranges), with our own code, texts and look.

## Contents

- [Using it](#using-it)
- [Testing and security](#testing-and-security)
- [Architecture](#architecture)
- [Install](#install)
- [Development](#development)
- [License](#license)

## Using it

Drop one or more race files. Each race shows its distance (snapped to a standard one, editable),
finish time (moving time, editable), whether it is a trail race and whether to use it. The best
race of up to 100 minutes sets the zones.

How the numbers are made (all in [`assets/zonas-calc.js`](assets/zonas-calc.js)):

1. The file becomes moving time, distance and climb; each 25 m slice is weighted by the energy
   cost of its gradient (Minetti et al. 2002), giving the time the race would take on flat ground.
2. Distance and flat time give a VDOT (Daniels and Gilbert 1979).
3. LT2 is the speed whose oxygen cost is 86% of VDOT; LT1 is 85% of LT2's speed (band 80–90%).
4. Threshold heart rate is the race's steady heart rate divided by a duration factor (a 5 km race
   runs above threshold, a half marathon below); LT1 heart rate is 90% of it.
5. Threshold interval paces are multiples of LT2 speed by repetition length, capped at race pace.

Results can be copied as text, downloaded as PNG or PDF (a picture, made in the browser) or
posted to Mastodon through the visitor's own instance (a share link; the picture is attached by
hand).

Signed in with a bolha account (id.bolha.us), a report can be saved to a personal history:
the list, LT1 and LT2 over time, reopen, delete one or everything. Only numbers are kept, never the
file or the track ([ADR 0003](docs/decisions/0003-history-with-bolha-sign-in.md)). The tool itself
needs no account.

See [docs/decisions/0002-math-in-the-browser.md](docs/decisions/0002-math-in-the-browser.md).

Open the site. Pages are in Portuguese and English: the browser's language is used, and the
PT/EN links switch it (remembered in a cookie). `/screenshots` shows the tool filled in with
made-up races (remade by `scripts/screenshots/run.sh`). Release notes are at `/release-notes`, and
the same data as JSON at `/release-notes.json`.

## Testing and security

**Every pipeline.** GitLab CI ([`.gitlab-ci.yml`](.gitlab-ci.yml), plus the shared security
stage from `open/base/ci-templates`, file `security.yml`) runs on every push to `main` and on
merge requests. The image is built and published only from `main`.

- Blocking (the pipeline fails and no image is published):
  - `go vet`, a `gofmt` check and the test suite;
  - `govulncheck`: known vulnerabilities in Go code paths this app actually reaches;
  - `betterleaks`: secrets committed to the repository (maintained Gitleaks successor, v1);
  - `trivy`: critical vulnerabilities that have a fix, secrets and misconfigurations.
- Informative (reported, not blocking): `gosec`, `semgrep`, `hadolint` (Dockerfile), `yamllint`,
  and `poutine` (security of the CI pipeline itself).

**The test suite** runs the real routes and templates:

- security headers on every response (CSP without inline code, `nosniff`, referrer and frame
  policies), and no inline script or style in any page, so the CSP really holds;
- pages, 404, health check, robots.txt, release notes page and JSON, and that every `VERSION`
  has its changelog entry;
- language choice (query, cookie, browser, default) and every text present in both languages;
- a panic costs one request a 500 without showing its text;
- the container healthcheck finds the server whatever form `ZONAS_LISTEN` takes; bad settings
  are refused at start.

**Reviews.** None yet beyond the automated checks above. List here what is actually done
(manual review, Strix runs) with dates; don't claim more.

**Reporting a vulnerability.** Write to contato@gutocarvalho.net. Please don't open a public
issue for it.

## Architecture

**Why it exists.** Say what problem the app solves and why it is its own app.

**How it works.**

1. The browser asks for a page; the server picks the language and renders the page from the
   embedded templates.
2. Static files (CSS) come from the binary itself under `/assets/`.
3. The release notes are parsed from the embedded `CHANGELOG.md` at start.

**Components.**

```
browser ──HTTPS──▶ reverse proxy ──HTTP──▶ zonas (one static binary)
                                            ├─ templates/ and assets/ (embedded)
                                            └─ CHANGELOG.md, VERSION (embedded)
```

**Where data lives.** Nowhere: the app keeps no state. The only thing it sets is the language
cookie in the browser. (Update this when the app gets a database or a cache: say which data goes
where and for how long.)

## Install

```sh
cp .env.example .env     # adjust if needed
docker compose up -d --build
```

It listens on 127.0.0.1:8080; put it behind your reverse proxy with HTTPS. Settings:

| Variable | Default | Meaning |
|---|---|---|
| `ZONAS_LISTEN` | `:8080` | address to listen on (`host:port` or `:port`); the healthcheck follows it |
| `ZONAS_METRICS_LISTEN` | off | where `/metrics` (Prometheus) listens, like `:9090`; a port of its own, with no sign-in: never publish it |
| `ZONAS_DB_HOST` | SQLite | Where the history lives when it is PostgreSQL (`_PORT` 5432, `_NAME` and `_USER` zonas, `_PASSWORD`, `_SSLMODE` prefer). Needed for more than one replica; the first start copies the SQLite file ([ADR 0004](docs/decisions/0004-history-in-postgresql.md)). |
| `ZONAS_LANG` | `en` | language when the browser asks for neither pt nor en |

The published image is `registry.gutocarvalho.net/images/zonas:<X.Y.Z-BUILD>`.

## Development

See [AGENTS.md](AGENTS.md) for the commands, the map of the code and the rules a change must keep,
and [docs/decisions/](docs/decisions/) for why the expensive choices were made.

## License

MIT. See [LICENSE](LICENSE).
