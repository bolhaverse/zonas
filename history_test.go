package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gitlab.gutocarvalho.net/open/base/goweb/auth"
	"gitlab.gutocarvalho.net/open/base/goweb/pgkit/pgtest"
)

func mustServer(t *testing.T, cfg config, tmpl interface{ Name() string }, st *store) *server {
	t.Helper()
	tp, err := parseTemplates()
	if err != nil {
		t.Fatal(err)
	}
	s, err := newServer(cfg, tp, st)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// hist is a server with the history on, signing in with local accounts (the real app
// uses id.bolha.us; the history only sees auth.User, whichever provider made it).
type hist struct {
	t *testing.T
	h http.Handler
	s *server
}

func newHist(t *testing.T) *hist {
	t.Helper()
	dsn := ""
	if os.Getenv(pgtest.BackendEnv) == "postgres" { // CI runs every history test on both databases
		dsn = pgtest.DSN(t)
	}
	return histOn(t, dsn)
}

// histOn is newHist on a PostgreSQL database, so a test can put two replicas on one; "" is SQLite.
func histOn(t *testing.T, dsn string) *hist {
	t.Helper()
	dir := t.TempDir()
	file := filepath.Join(dir, "zonas.db")
	var st *store
	var err error
	if dsn != "" {
		st, err = openPostgres(dsn, file)
	} else {
		st, err = openStore(file)
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	users := &auth.FileStore{Path: filepath.Join(dir, "users.json")}
	for _, n := range []string{"ana", "bia"} {
		if err := auth.RunCLI(users, []string{"add", n, "viewer", "--password-stdin"}, strings.NewReader("correct horse battery "+n+"\n"), io.Discard); err != nil {
			t.Fatal(err)
		}
	}
	ac := auth.Config{App: "zonas", BaseURL: "https://zonas.test", Secret: []byte(strings.Repeat("s", 32)),
		Providers: []auth.Provider{&auth.Local{ProviderInfo: auth.ProviderInfo{ID: "local"}, Store: users, Key: []byte(strings.Repeat("k", 32))}}}
	cfg := config{listen: ":0", lang: "pt", family: "bolha", dataDir: dir, auth: &ac, dbURL: dsn}
	s := mustServer(t, cfg, nil, st)
	s.now = func() time.Time { return time.Date(2026, 12, 9, 13, 0, 0, 0, time.UTC) }
	return &hist{t: t, h: s.routes(), s: s}
}

func (h *hist) do(method, path string, form url.Values, site string, c *http.Cookie) *httptest.ResponseRecorder {
	var body io.Reader
	if form != nil {
		body = strings.NewReader(form.Encode())
	}
	r := httptest.NewRequest(method, "https://zonas.test"+path, body)
	if form != nil {
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	if site != "" {
		r.Header.Set("Sec-Fetch-Site", site)
	}
	if c != nil {
		r.AddCookie(c)
	}
	w := httptest.NewRecorder()
	h.h.ServeHTTP(w, r)
	return w
}

func (h *hist) login(name string) *http.Cookie {
	h.t.Helper()
	w := h.do("POST", "/login", url.Values{"name": {name}, "password": {"correct horse battery " + name}, "next": {"/"}}, "same-origin", nil)
	for _, c := range w.Result().Cookies() {
		if c.Name == "__Host-zonas" && c.Value != "" {
			return c
		}
	}
	h.t.Fatalf("login %s: %d %s", name, w.Code, w.Body.String())
	return nil
}

const goodReport = `{"method":1,"races":[{"id":1,"name":"Virtual 5K","date":1645369200000,
 "a":{"distM":5003.2,"movingS":1580.98,"flatRatio":0.9867,"climb":25,"climbPerKm":5,"hasEle":true,"hrSteady":171.0,"hrFlag":null},
 "distance":5000,"standard":true,"confirmed":false,"other":false,"time":1581,"trail":false,"use":true}],
 "result":{"lt1":{"speed":2.53,"lo":2.38,"hi":2.72},"lt2":{"speed":2.976,"lo":2.887,"hi":3.065},
 "hr":{"lt1":149,"lt2":166,"lt1lo":142,"lt1hi":156,"lt2lo":160,"lt2hi":172,"n":1},"best":1}}`

func (h *hist) save(c *http.Cookie, rep string) *httptest.ResponseRecorder {
	return h.do("POST", "/history", url.Values{"report": {rep}}, "same-origin", c)
}

func TestHistorySaveListOpenDelete(t *testing.T) {
	h := newHist(t)
	ana := h.login("ana")
	if w := h.save(ana, goodReport); w.Code != http.StatusSeeOther || w.Header().Get("Location") != "/history?saved=1" {
		t.Fatalf("save: %d %s", w.Code, w.Header().Get("Location"))
	}
	if rows, err := h.s.st.list("local:ana"); err != nil || len(rows) != 1 {
		t.Fatalf("owner key: %d rows, %v", len(rows), err)
	}
	w := h.do("GET", "/history", nil, "", ana)
	body := w.Body.String()
	for _, want := range []string{"Virtual 5K", "5:36", "6:35", "166 bpm", "149 bpm", "09/12/2026 10:00", "/history/1", `data-date="2022-02-20"`} {
		if !strings.Contains(body, want) {
			t.Errorf("history page lacks %q", want)
		}
	}
	// reopened: the page gets the report for zonas.js, and nothing but known fields
	w = h.do("GET", "/history/1", nil, "", ana)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `id="zonas-saved"`) || !strings.Contains(w.Body.String(), `Virtual 5K`) {
		t.Fatalf("open: %d", w.Code)
	}
	if w = h.do("POST", "/history/1/delete", url.Values{}, "same-origin", ana); w.Code != http.StatusSeeOther {
		t.Fatalf("delete: %d", w.Code)
	}
	if w = h.do("GET", "/history/1", nil, "", ana); w.Code != 404 {
		t.Fatalf("deleted report still opens: %d", w.Code)
	}
}

func TestHistoryIsPrivate(t *testing.T) {
	h := newHist(t)
	ana, bia := h.login("ana"), h.login("bia")
	h.save(ana, goodReport)
	if w := h.do("GET", "/history/1", nil, "", bia); w.Code != 404 {
		t.Errorf("bia opened ana's report: %d", w.Code)
	}
	if w := h.do("POST", "/history/1/delete", url.Values{}, "same-origin", bia); w.Code != 404 {
		t.Errorf("bia deleted ana's report: %d", w.Code)
	}
	if w := h.do("GET", "/history", nil, "", bia); strings.Contains(w.Body.String(), "Virtual 5K") {
		t.Error("bia's list shows ana's report")
	}
	h.do("POST", "/history/delete-all", url.Values{}, "same-origin", bia)
	if w := h.do("GET", "/history/1", nil, "", ana); w.Code != 200 {
		t.Errorf("bia's delete-all took ana's report: %d", w.Code)
	}
}

func TestHistoryNeedsSignInAndCSRF(t *testing.T) {
	h := newHist(t)
	if w := h.do("GET", "/history", nil, "", nil); w.Code != http.StatusFound || !strings.HasPrefix(w.Header().Get("Location"), "/login?next=") {
		t.Errorf("anonymous history: %d %s", w.Code, w.Header().Get("Location"))
	}
	// signed out (or the session expired): back to /save, where the page restores the races
	if w := h.save(nil, goodReport); w.Header().Get("Location") != "/save?error=session" {
		t.Errorf("anonymous save: %d %q", w.Code, w.Header().Get("Location"))
	}
	ana := h.login("ana")
	if w := h.do("POST", "/history", url.Values{"report": {goodReport}}, "cross-site", ana); w.Code == http.StatusSeeOther {
		t.Error("cross-site save accepted")
	}
	// a refused report also goes back to /save, never to an error page that loses the races
	if w := h.save(ana, `{"method":1,"races":[]}`); w.Header().Get("Location") != "/save?error=refused" {
		t.Errorf("refused save: %d %q", w.Code, w.Header().Get("Location"))
	}
	if rows, _ := h.s.st.list("local:ana"); len(rows) != 0 {
		t.Errorf("refused report stored: %d rows", len(rows))
	}
	if w := h.do("POST", "/history/delete-all", url.Values{}, "cross-site", ana); w.Code == http.StatusSeeOther {
		t.Error("cross-site delete-all accepted")
	}
	// the tool itself stays open to everyone
	if w := h.do("GET", "/", nil, "", nil); w.Code != 200 || !strings.Contains(w.Body.String(), "/login?next=") {
		t.Errorf("anonymous tool page: %d", w.Code)
	}
}

func TestReportValidation(t *testing.T) {
	var base map[string]any
	if err := json.Unmarshal([]byte(goodReport), &base); err != nil {
		t.Fatal(err)
	}
	mut := func(f func(m map[string]any)) string {
		var m map[string]any
		_ = json.Unmarshal([]byte(goodReport), &m)
		f(m)
		b, _ := json.Marshal(m)
		return string(b)
	}
	race := func(m map[string]any) map[string]any { return m["races"].([]any)[0].(map[string]any) }
	bad := map[string]string{
		"unknown field (a track)": mut(func(m map[string]any) { race(m)["points"] = []any{map[string]any{"lat": -23.5, "lon": -46.6}} }),
		"no races":                mut(func(m map[string]any) { m["races"] = []any{} }),
		"future method":           mut(func(m map[string]any) { m["method"] = 99 }),
		"absurd speed":            mut(func(m map[string]any) { m["result"].(map[string]any)["lt2"].(map[string]any)["speed"] = 99 }),
		"LT1 faster than LT2": mut(func(m map[string]any) {
			m["result"].(map[string]any)["lt1"] = map[string]any{"speed": 3.5, "lo": 3.4, "hi": 3.6}
		}),
		"heart rate 400":     mut(func(m map[string]any) { race(m)["a"].(map[string]any)["hrSteady"] = 400 }),
		"best is not a race": mut(func(m map[string]any) { m["result"].(map[string]any)["best"] = 7 }),
		"long name":          mut(func(m map[string]any) { race(m)["name"] = strings.Repeat("x", 200) }),
		"two documents":      goodReport + goodReport,
		"too big":            strings.Repeat(" ", maxReportBytes+10) + goodReport,
	}
	for name, s := range bad {
		if _, _, err := parseReport(strings.NewReader(s)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	rep, clean, err := parseReport(strings.NewReader(mut(func(m map[string]any) { race(m)["name"] = "  Meia\tdo Rio\x00 " })))
	if err != nil {
		t.Fatal(err)
	}
	if rep.Races[0].Name != "Meiado Rio" || strings.Contains(string(clean), "\\u0000") {
		t.Errorf("name not cleaned: %q", rep.Races[0].Name)
	}
}

func TestHistoryLimit(t *testing.T) {
	h := newHist(t)
	ana := h.login("ana")
	for i := 0; i < maxReports; i++ {
		if w := h.save(ana, goodReport); w.Header().Get("Location") != "/history?saved=1" {
			t.Fatalf("save %d: %s", i, w.Header().Get("Location"))
		}
	}
	if w := h.save(ana, goodReport); w.Header().Get("Location") != "/history?full=1" {
		t.Fatalf("over the limit: %s", w.Header().Get("Location"))
	}
}

// The production sign-in: id.bolha.us over OIDC, anyone it lets in, no roles.
func TestAuthConfigFile(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "zonas.yaml")
	yaml := "auth:\n  providers:\n    - id: idbolha\n      type: oidc\n      label: bolha\n      issuer: https://id.bolha.us\n" +
		"      scopes: [openid, profile]\n      client_id_env: ZONAS_ID_CLIENT_ID\n      client_secret_env: ZONAS_ID_CLIENT_SECRET\n      sign_in_without_role: true\n"
	if err := os.WriteFile(f, []byte(yaml), 0o600); err != nil {
		t.Fatal(err)
	}
	for k, v := range map[string]string{"ZONAS_AUTH_CONFIG": f, "ZONAS_BASE_URL": "https://zonas.bolha.fit",
		"ZONAS_SECRET": strings.Repeat("x", 32), "ZONAS_ID_CLIENT_ID": "zonas", "ZONAS_ID_CLIENT_SECRET": "s3cret", "ZONAS_DATA": dir} {
		t.Setenv(k, v)
	}
	c, err := loadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if c.auth == nil || c.dataDir != dir {
		t.Fatalf("auth not loaded: %+v", c)
	}
	// and the server really starts with it: OIDC, no roles, everyone the id lets in
	st, err := openStore(filepath.Join(dir, "zonas.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	s := mustServer(t, c, nil, st)
	h := s.routes()
	for path, want := range map[string]int{"/": 200, "/save": 200, "/history": http.StatusFound} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "https://zonas.bolha.fit"+path, nil))
		if w.Code != want {
			t.Errorf("%s: %d, want %d", path, w.Code, want)
		}
	}
}

func TestHistoryPagesHaveNothingInline(t *testing.T) {
	h := newHist(t)
	ana := h.login("ana")
	h.save(ana, goodReport)
	h.save(ana, goodReport)
	for _, path := range []string{"/", "/history", "/history/1", "/history/delete-all"} {
		w := h.do("GET", path, nil, "", ana)
		if w.Code != 200 {
			t.Errorf("%s: %d", path, w.Code)
		}
		for _, bad := range []string{"<script>", "<style", " style=", " onclick=", " onload="} {
			if strings.Contains(w.Body.String(), bad) {
				t.Errorf("%s has inline %q, which the CSP blocks", path, bad)
			}
		}
	}
}

// Saving while signed out: the sign-in comes back to /save, where zonas.js restores the races.
func TestSignInReturnsToSave(t *testing.T) {
	h := newHist(t)
	w := h.do("POST", "/login", url.Values{"name": {"ana"}, "password": {"correct horse battery ana"}, "next": {"/save"}}, "same-origin", nil)
	if loc := w.Header().Get("Location"); loc != "/save" {
		t.Fatalf("after sign-in: %d %q", w.Code, loc)
	}
	if w := h.do("GET", "/save", nil, "", h.login("ana")); w.Code != 200 || !strings.Contains(w.Body.String(), `id="save-form"`) {
		t.Fatalf("/save: %d", w.Code)
	}
}

// A race name is free text that comes back on two pages: inside the JSON <script> of the
// reopened report and in the history table. Neither may let it out as markup.
func TestHistoryNameCannotBreakOut(t *testing.T) {
	h := newHist(t)
	ana := h.login("ana")
	evil := `</script><img src=x onerror=alert(1)>`
	name, _ := json.Marshal(evil)
	rep := strings.Replace(goodReport, `"Virtual 5K"`, string(name), 1)
	if w := h.save(ana, rep); w.Header().Get("Location") != "/history?saved=1" {
		t.Fatalf("save: %d %q", w.Code, w.Header().Get("Location"))
	}
	for _, path := range []string{"/history", "/history/1"} {
		body := h.do("GET", path, nil, "", ana).Body.String()
		if strings.Contains(body, "<img src=x") || strings.Contains(body, "</script><img") {
			t.Errorf("%s lets the name out: %s", path, body)
		}
	}
}
