package main

import (
	"bytes"
	"fmt"
	"html/template"
	"io/fs"
	"log"
	"log/slog"
	"net/http"
	"runtime/debug"
	"strings"
	"time"

	"gitlab.gutocarvalho.net/open/base/goweb/auth"
	"gitlab.gutocarvalho.net/open/base/goweb/auth/authdb"
	"gitlab.gutocarvalho.net/open/base/goweb/probe"
	"gitlab.gutocarvalho.net/open/bolha/zonas/internal/relnotes"
)

type server struct {
	cfg  config
	tmpl *template.Template
	st   *store     // nil without sign-in: no history
	auth *auth.Auth // nil without sign-in
	now  func() time.Time

	probes *probe.Probes // /livez, /readyz and the stop
	authDB *auth.DB      // the sessions that ended, with PostgreSQL; else nil
}

func newServer(cfg config, tmpl *template.Template, st *store) (*server, error) {
	s := &server{probes: probe.New(), cfg: cfg, tmpl: tmpl, st: st, now: time.Now}
	// Only SQLite counts for /readyz. PostgreSQL is shared: if it stops, every replica would leave
	// at once and take the tool with it, which works without the history (decision 0004).
	if st != nil && cfg.dbURL == "" {
		s.probes.Check("database", st.db.PingContext)
	}
	if cfg.auth == nil || st == nil {
		return s, nil
	}
	ac := *cfg.auth
	ac.Title, ac.Family, ac.Version = "zonas", cfg.family, version
	ac.Lang = s.language
	ac.OnError = func(w http.ResponseWriter, r *http.Request, status int, _ string) { s.renderError(w, r, status) }
	ac.OnEvent = func(_ *http.Request, e auth.Event) {
		// account ids only: never the account's reports, names or tokens
		log.Printf("auth %s %s:%s %s", e.Kind, e.Source, e.Account, e.Detail)
	}
	if cfg.dbURL != "" { // signing out at one replica ends the session at the others
		d, err := authdb.Setup(cfg.dbURL, &ac, nil)
		if err != nil {
			return nil, err
		}
		s.authDB = d
	}
	a, err := auth.New(ac)
	if err != nil {
		return nil, err
	}
	s.auth = a
	return s, nil
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	s.probes.Register(mux)                      // /livez and /readyz
	mux.Handle("GET /healthz", s.probes.Live()) // the old name, for the container healthcheck
	mux.HandleFunc("GET /robots.txt", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		fmt.Fprint(w, "User-agent: *\nDisallow: /\n")
	})
	assets, err := fs.Sub(assetFS, "assets")
	if err != nil {
		panic(err)
	}
	mux.Handle("GET /assets/", http.StripPrefix("/assets/", http.FileServerFS(assets)))
	mux.HandleFunc("GET /{$}", s.handleIndex)
	if s.auth != nil {
		mux.HandleFunc("GET /save", s.handleIndex) // the tool again, after signing in to save: zonas.js brings the races back
		s.auth.Register(mux)
		s.historyRoutes(mux)
	}
	mux.HandleFunc("GET /release-notes", s.handleNotes)
	mux.HandleFunc("GET /screenshots", s.handleShots)
	mux.Handle("GET /release-notes.json", relnotes.JSONHandler("zonas", version, releases))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		s.renderError(w, r, http.StatusNotFound)
	})
	return recoverPanics(securityHeaders(mux))
}

// securityHeaders go on every response. The CSP allows only the app's own files: no
// inline script or style, no third party. Loosen it per directive, with a comment
// saying why, when a page really needs more.
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		// connect-src 'self': the bolha bar the edge injects (/__bolha/bar.js) fetches its menu
		// from this host. The page itself makes no requests (ADR 0002).
		h.Set("Content-Security-Policy", "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("X-Robots-Tag", "noindex, nofollow")
		next.ServeHTTP(w, r)
	})
}

// recoverPanics turns a panic in one request into a 500 for that request only, and
// logs the stack. The visitor never sees the panic text.
func recoverPanics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				slog.Error("panic", "method", r.Method, "path", r.URL.Path, "panic", fmt.Sprint(v), "stack", string(debug.Stack()))
				http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// parseTemplates loads the pages with the helpers they use.
func parseTemplates() (*template.Template, error) {
	return template.New("").Funcs(template.FuncMap{
		// fill replaces {key} in a translated text: {{.T.zone_n | fill "n" "2"}}
		"fill": func(key, value, text string) string { return strings.ReplaceAll(text, "{"+key+"}", value) },
	}).ParseFS(templateFS, "templates/*.html")
}

// page is what every template gets.
type page struct {
	Lang     string
	Family   string // bolha | gcn: picks the accent and the "part of" link (VISUAL.md)
	T        map[string]string
	Version  string
	Path     string
	Notes    bool
	Shots    []shot            // the screenshots page
	Peek     []shot            // the two example pictures on the tool page
	Index    bool              // the tool page: loads zonas.js and its texts
	Unitsel  bool              // the km/mi switch without the tool (the history page)
	JS       map[string]string // texts for zonas.js, rendered as JSON
	Releases template.HTML
	Status   int

	// sign-in and history (only when configured)
	History bool          // the app keeps a history: show the sign-in link and the save button
	User    *auth.User    // signed in, if anyone
	CSRF    template.HTML // hidden input for the page's forms
	Next    string        // where /login comes back to
	Saved   *savedView    // a report reopened from the history
	Hist    *historyView  // the history page
	Message string        // a one-line notice (saved, deleted)
	Count   int           // for the delete-everything page
}

func (s *server) newPage(w http.ResponseWriter, r *http.Request) page {
	lang := s.language(w, r)
	p := page{Lang: lang, Family: s.cfg.family, T: translations[lang], Version: version, Path: r.URL.Path, Next: r.URL.Path}
	if s.auth != nil {
		p.History = true
		if u, ok := s.auth.User(r); ok {
			p.User = &u
		}
		p.CSRF = s.auth.CSRFInput(w, r)
	}
	return p
}

func (s *server) handleIndex(w http.ResponseWriter, r *http.Request) {
	p := s.newPage(w, r)
	p.Index, p.JS, p.Peek = true, p.T, peek
	s.render(w, http.StatusOK, "index.html", p)
}

// shot: one screenshot of the tool filled in, in assets/shots/<name>-<lang>-<theme>.webp,
// made by scripts/screenshots from synthetic races. Sizes are the pictures' own (2x), so
// the page keeps its place while they load.
type shot struct {
	Name   string
	Width  int
	Height map[string]int // by language: the texts wrap differently
}

var shots = []shot{
	{"races", 2176, map[string]int{"pt": 2956, "en": 2956}},
	{"curve", 2176, map[string]int{"pt": 1228, "en": 1228}},
	{"limits", 2176, map[string]int{"pt": 1422, "en": 1322}},
	{"week", 2176, map[string]int{"pt": 656, "en": 656}},
	{"intervals", 2176, map[string]int{"pt": 1934, "en": 1884}},
	{"history", 2176, map[string]int{"pt": 1812, "en": 1812}},
}

// peek: the two pictures on the home page, made narrow so they read well side by side.
var peek = []shot{
	{"home-curve", 1080, map[string]int{"pt": 714, "en": 714}},
	{"home-pace", 1080, map[string]int{"pt": 714, "en": 714}},
}

// handleShots: what the tool looks like filled in, for whoever has no race file at hand.
func (s *server) handleShots(w http.ResponseWriter, r *http.Request) {
	p := s.newPage(w, r)
	p.Shots = shots
	s.render(w, http.StatusOK, "screenshots.html", p)
}

func (s *server) handleNotes(w http.ResponseWriter, r *http.Request) {
	p := s.newPage(w, r)
	p.Notes, p.Releases = true, relnotes.HTML(releases)
	s.render(w, http.StatusOK, "notes.html", p)
}

// renderError shows a translated error page. Never put an internal error's text
// (database, upstream API, file paths) on a page: log it and show the status.
func (s *server) renderError(w http.ResponseWriter, r *http.Request, status int) {
	p := s.newPage(w, r)
	p.Status = status
	s.render(w, status, "error.html", p)
}

// render executes into a buffer first, so a template error becomes a clean 500
// instead of half a page.
func (s *server) render(w http.ResponseWriter, status int, name string, data page) {
	var buf bytes.Buffer
	if err := s.tmpl.ExecuteTemplate(&buf, name, data); err != nil {
		log.Printf("template %s: %v", name, err)
		http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	w.Write(buf.Bytes()) // #nosec G104 -- the client went away; nothing to do
}
