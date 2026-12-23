// zonas: training zones from your own races. The arithmetic runs in the browser; the
// server serves the page and, for people signed in with their bolha account
// (id.bolha.us), keeps the reports they choose to save. See README.md.
package main

import (
	"context"
	"embed"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
	_ "time/tzdata" // the history shows times in America/Sao_Paulo; distroless has no zoneinfo

	"gitlab.gutocarvalho.net/open/base/goweb/auth"
	"gitlab.gutocarvalho.net/open/base/goweb/logkit"
	"gitlab.gutocarvalho.net/open/base/goweb/metrics"
)

//go:embed templates/*.html
var templateFS embed.FS

//go:embed assets
var assetFS embed.FS

// config holds every setting. All of them come from ZONAS_* environment variables
// (see .env.example), plus the sign-in file ZONAS_AUTH_CONFIG names.
type config struct {
	listen  string // address to listen on, host:port; ":8080" listens on every address
	lang    string // language when the browser asks for neither pt nor en
	family  string // bolha (yellow) or gcn (red): the look, see VISUAL.md
	dataDir string // the SQLite file lives here (ZONAS_DATA)
	dbURL   string // PostgreSQL, from ZONAS_DB_*; empty: SQLite
	// auth is nil when no sign-in is configured: the tool works, without the history.
	auth *auth.Config

	metrics metrics.Config // the /metrics listener; off when empty
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func loadConfig() (config, error) {
	c := config{
		listen: env("ZONAS_LISTEN", ":8080"),
		lang:   env("ZONAS_LANG", "en"),
		family: env("ZONAS_FAMILY", "bolha"),
	}
	if c.family != "bolha" && c.family != "gcn" {
		return c, fmt.Errorf("ZONAS_FAMILY must be bolha or gcn, got %q", c.family)
	}
	if _, _, err := net.SplitHostPort(c.listen); err != nil {
		return c, fmt.Errorf("ZONAS_LISTEN must be host:port or :port, got %q", c.listen)
	}
	c.metrics.Listen = os.Getenv("ZONAS_METRICS_LISTEN")
	if c.metrics.Check() != nil {
		return c, fmt.Errorf("ZONAS_METRICS_LISTEN must be host:port or :port, got %q", c.metrics.Listen)
	}
	if _, ok := translations[c.lang]; !ok {
		return c, fmt.Errorf("ZONAS_LANG must be pt or en, got %q", c.lang)
	}
	c.dataDir = env("ZONAS_DATA", "/data")
	if os.Getenv("ZONAS_AUTH_CONFIG") != "" || os.Getenv("ZONAS_AUTH") != "" {
		ac, err := auth.FromEnv("ZONAS", os.Getenv, c.dataDir)
		if err != nil {
			return c, err
		}
		c.auth = &ac
		if c.dbURL, err = pgURL(); err != nil {
			return c, err
		}
	}
	return c, nil
}

// healthURL is where the container healthcheck finds the server. It follows
// ZONAS_LISTEN: a wildcard or empty host means "this machine".
func healthURL(listen string) (string, error) {
	host, port, err := net.SplitHostPort(listen)
	if err != nil {
		return "", err
	}
	switch host {
	case "", "0.0.0.0", "::":
		host = "127.0.0.1"
	}
	return "http://" + net.JoinHostPort(host, port) + "/healthz", nil
}

func healthcheck() int {
	u, err := healthURL(env("ZONAS_LISTEN", ":8080"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get(u) // #nosec G107 -- local health probe, URL built from our own listen address
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func main() {
	health := flag.Bool("healthcheck", false, "probe the local server and exit (for the container healthcheck)")
	flag.Parse()
	if *health {
		os.Exit(healthcheck())
	}
	logkit.Init("zonas", version) // one JSON object per line from here on
	cfg, err := loadConfig()
	if err != nil {
		logkit.Fatal(err)
	}
	tmpl, err := parseTemplates()
	if err != nil {
		logkit.Fatal(err)
	}
	var st *store
	if cfg.auth != nil {
		file := filepath.Join(cfg.dataDir, "zonas.db")
		if cfg.dbURL != "" {
			st, err = openPostgres(cfg.dbURL, file)
		} else if st, err = openStore(file); err != nil {
			err = fmt.Errorf("database in ZONAS_DATA=%s: %w", cfg.dataDir, err)
		}
		if err != nil {
			logkit.Fatal(err)
		}
		defer st.Close()
	}
	s, err := newServer(cfg, tmpl, st)
	if err != nil {
		logkit.Fatal(err)
	}
	m := s.newMetrics()
	srv := &http.Server{
		Addr:              cfg.listen,
		Handler:           m.HTTP(s.routes()),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      30 * time.Second, // keep every handler's own budget below this
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := m.Start(ctx, cfg.metrics.Listen); err != nil {
		logkit.Fatal(err)
	}
	log.Printf("zonas %s listening on %s (history %s)", version, cfg.listen, map[bool]string{true: "on", false: "off: no ZONAS_AUTH_CONFIG"}[st != nil])
	if err := s.probes.Serve(ctx, srv); err != nil { // returns after the requests in flight end
		logkit.Fatal(err)
	}
}
