package main

import (
	"bytes"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"gitlab.gutocarvalho.net/open/base/goweb/pgkit/pgtest"
)

// These run where GOWEB_TEST_POSTGRES points at a server (CI does), else they skip.

// oldFile is a SQLite history as 0.4 left it: two people, a gap in the ids, a report without
// heart rate, accents.
func oldFile(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "zonas.db")
	st, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 7 {
		rep, data, err := parseReport(strings.NewReader(strings.Replace(goodReport, "Virtual 5K", fmt.Sprintf("São Silvestre %d ⛰", i), 1)))
		if err != nil {
			t.Fatal(err)
		}
		if i == 3 {
			rep.Result.HR = nil
		}
		if _, err := st.add([]string{"idbolha:1", "idbolha:2"}[i%2], time.Date(2026, 12, 9, 13, i, 0, 0, time.UTC), rep, data); err != nil {
			t.Fatal(err)
		}
	}
	if ok, err := st.remove("idbolha:1", 5); !ok || err != nil {
		t.Fatal(ok, err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestImportFromSQLite(t *testing.T) {
	dsn, path := pgtest.DSN(t), oldFile(t)
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup // two replicas starting together copy it once
	stores := make([]*store, 2)
	for i := range stores {
		wg.Go(func() {
			st, err := openPostgres(dsn, path)
			if err != nil {
				t.Error(err)
				return
			}
			stores[i] = st
		})
	}
	wg.Wait()
	if t.Failed() {
		return
	}
	defer stores[0].Close()
	defer stores[1].Close()
	old, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer old.Close()
	want, _ := allReports(old.db)
	got, err := allReports(stores[1].db)
	if err != nil || len(got) != 6 || fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("%d of %d reports, %v", len(got), len(want), err)
	}
	if got[3].hr1.Valid || !strings.Contains(got[0].bestName, "São Silvestre") {
		t.Errorf("%+v", got[3])
	}
	rep, data, _ := parseReport(strings.NewReader(goodReport))
	if id, err := stores[0].add("idbolha:9", time.Now(), rep, data); err != nil || id != 8 {
		t.Errorf("the next report got id %d (%v), want 8", id, err)
	}
	if ok, _ := stores[0].remove("idbolha:1", 1); !ok { // a later start must not bring it back
		t.Error("not removed")
	}
	again, err := openPostgres(dsn, path)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	if got, _ := allReports(again.db); len(got) != 6 {
		t.Errorf("%d reports after a second start, want 6", len(got))
	}
	if after, _ := os.ReadFile(path); !bytes.Equal(before, after) {
		t.Error("the import changed the SQLite file, the way back")
	}
}

// Never over reports that are already there, and a refusal leaves nothing behind.
func TestImportRefusesAFullDatabase(t *testing.T) {
	dsn := pgtest.DSN(t)
	st, err := openPostgres(dsn, filepath.Join(t.TempDir(), "none.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	rep, data, _ := parseReport(strings.NewReader(goodReport))
	if _, err := st.add("idbolha:9", time.Now(), rep, data); err != nil {
		t.Fatal(err)
	}
	path := oldFile(t)
	for range 2 {
		if s, err := openPostgres(dsn, path); err == nil {
			s.Close()
			t.Fatal("imported over existing reports")
		}
	}
	if got, _ := allReports(st.db); len(got) != 1 {
		t.Errorf("%d reports, want 1", len(got))
	}
}

func TestTwoReplicas(t *testing.T) {
	dsn := pgtest.DSN(t)
	a, b := histOn(t, dsn), histOn(t, dsn)
	ana := a.login("ana")
	if w := a.save(ana, goodReport); w.Header().Get("Location") != "/history?saved=1" {
		t.Fatalf("save: %d %q", w.Code, w.Header().Get("Location"))
	}
	if w := b.do("GET", "/history/1", nil, "", ana); w.Code != 200 {
		t.Fatalf("the other replica: %d", w.Code)
	}
	if w := a.do("POST", "/logout", url.Values{}, "same-origin", ana); w.Code >= 400 {
		t.Fatalf("logout: %d", w.Code)
	}
	for name, h := range map[string]*hist{"same": a, "other": b} {
		if w := h.do("GET", "/history", nil, "", ana); w.Code == 200 {
			t.Errorf("signed out, the %s replica still shows the history", name)
		}
	}
	// the ceiling holds with both saving at once
	rep, data, _ := parseReport(strings.NewReader(goodReport))
	for range maxReports - 3 {
		if _, err := a.s.st.add("local:bia", time.Now(), rep, data); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	for i := range 10 {
		wg.Go(func() { _, _ = []*hist{a, b}[i%2].s.st.add("local:bia", time.Now(), rep, data) })
	}
	wg.Wait()
	if rows, err := b.s.st.list("local:bia"); err != nil || len(rows) != maxReports {
		t.Errorf("%d reports, want %d (%v)", len(rows), maxReports, err)
	}
}

// Without the database the tool stays up, signed out; the metrics say what is wrong.
func TestToolWithoutTheDatabase(t *testing.T) {
	h := histOn(t, pgtest.DSN(t))
	ana := h.login("ana")
	h.s.st.Close()
	if err := h.s.authDB.SQL.Close(); err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]int{"/": 200, "/livez": 200, "/readyz": 200} {
		if w := h.do("GET", path, nil, "", ana); w.Code != want {
			t.Errorf("%s: %d, want %d", path, w.Code, want)
		}
	}
	if w := h.do("GET", "/history", nil, "", ana); w.Code == 200 {
		t.Error("a session was accepted without the database")
	}
	var out bytes.Buffer
	if err := h.s.newMetrics().Write(t.Context(), &out); err != nil || !strings.Contains(out.String(), `app_health_status{check="database"} 2`) {
		t.Errorf("metrics: %v\n%s", err, out.String())
	}
}

func TestDBSettings(t *testing.T) {
	if u, err := pgURL(); u != "" || err != nil {
		t.Fatalf("without ZONAS_DB_HOST: %q %v", u, err)
	}
	t.Setenv("ZONAS_DB_HOST", "db.example")
	if _, err := pgURL(); err == nil || !strings.Contains(err.Error(), "ZONAS_DB_PASSWORD") {
		t.Errorf("no password: %v", err)
	}
	t.Setenv("ZONAS_DB_PASSWORD", "p@ss/w?rd")
	u, err := pgURL()
	if err != nil {
		t.Fatal(err)
	}
	p, err := url.Parse(u)
	if err != nil || p.Host != "db.example:5432" || p.Path != "/zonas" {
		t.Fatalf("%v %v", p.Redacted(), err)
	}
	if pw, _ := p.User.Password(); pw != "p@ss/w?rd" {
		t.Error("the password did not survive the URL")
	}
}
