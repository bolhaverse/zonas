package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The screenshots page shows every picture it names, in each language and theme.
func TestScreenshotsPage(t *testing.T) {
	ts := testServer(t)
	for _, lang := range []string{"pt", "en"} {
		res, body := get(t, ts.URL+"/screenshots?lang="+lang)
		if res.StatusCode != 200 || !strings.Contains(body, `aria-current="page">`+translations[lang]["shots"]) {
			t.Fatalf("%s: %d, or the menu doesn't mark it", lang, res.StatusCode)
		}
		for _, s := range shots {
			if s.Height[lang] == 0 {
				t.Errorf("%s has no height in %s", s.Name, lang)
			}
			for _, theme := range []string{"light", "dark"} {
				path := "/assets/shots/" + s.Name + "-" + lang + "-" + theme + ".webp"
				if !strings.Contains(body, path) {
					t.Errorf("%s: the page lacks %s", lang, path)
				}
				if r, _ := get(t, ts.URL+path); r.StatusCode != 200 {
					t.Errorf("%s: %d", path, r.StatusCode)
				}
			}
		}
	}
	if _, body := get(t, ts.URL+"/"); !strings.Contains(body, `href="/screenshots"`) {
		t.Fatal("the top menu has no link to the screenshots")
	}
}

// The home page shows the two example pictures and the way to the rest; a report reopened
// from the history keeps the section in the page (zonas.js toggles it) but hidden and empty.
func TestHomePeek(t *testing.T) {
	ts := testServer(t)
	for _, lang := range []string{"pt", "en"} {
		_, body := get(t, ts.URL+"/?lang="+lang)
		if !strings.Contains(body, `id="peek" aria-labelledby="peek-h">`) || !strings.Contains(body, translations[lang]["peek_more"]) {
			t.Errorf("%s: the home page lacks the example or its link", lang)
		}
		for _, s := range peek {
			for _, theme := range []string{"light", "dark"} {
				path := "/assets/shots/" + s.Name + "-" + lang + "-" + theme + ".webp"
				if !strings.Contains(body, path) {
					t.Errorf("%s: the home page lacks %s", lang, path)
				}
				if r, _ := get(t, ts.URL+path); r.StatusCode != 200 {
					t.Errorf("%s: %d", path, r.StatusCode)
				}
			}
		}
	}
	tmpl, err := parseTemplates()
	if err != nil {
		t.Fatal(err)
	}
	var b strings.Builder
	if err := tmpl.ExecuteTemplate(&b, "index.html", page{Lang: "pt", T: translations["pt"], Index: true}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(b.String(), `aria-labelledby="peek-h" hidden>`) || strings.Contains(b.String(), "home-curve-pt") {
		t.Error("without pictures the section must be there, hidden and empty")
	}
}

// TestScreenshotPages writes the pages scripts/screenshots photographs: a history with
// the made-up reports of races.mjs, and the last one reopened. Only with ZONAS_SHOTS set.
func TestScreenshotPages(t *testing.T) {
	dir := os.Getenv("ZONAS_SHOTS")
	if dir == "" {
		t.Skip("ZONAS_SHOTS not set: run scripts/screenshots/run.sh")
	}
	var reps []string
	b, err := os.ReadFile(filepath.Join(dir, "reports.json"))
	if err != nil || json.Unmarshal(b, &reps) != nil || len(reps) != 3 {
		t.Fatalf("reports.json: %v", err)
	}
	h := newHist(t)
	ana := h.login("ana")
	for i, r := range reps {
		d := []time.Time{time.Date(2026, 3, 23, 12, 0, 0, 0, time.UTC), time.Date(2026, 6, 15, 12, 0, 0, 0, time.UTC), time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)}[i]
		h.s.now = func() time.Time { return d }
		if w := h.save(ana, r); w.Code != http.StatusSeeOther {
			t.Fatalf("save %d: %d %s", i, w.Code, w.Body.String())
		}
	}
	for _, l := range []string{"pt", "en"} {
		for name, path := range map[string]string{"hist": "/history?lang=" + l, "report": "/history/3?lang=" + l} {
			w := h.do("GET", path, nil, "", ana)
			if err := os.WriteFile(filepath.Join(dir, name+"-"+l+".html"), w.Body.Bytes(), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
}
