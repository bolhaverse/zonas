package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// The history: reports a signed-in person chose to save (decision 0003). Anyone with an
// account that id.bolha.us lets in may sign in; there are no roles. Every query carries
// the owner, so one account never reads or deletes another's report (TestHistoryIsPrivate).

var saoPaulo = func() *time.Location {
	if l, err := time.LoadLocation("America/Sao_Paulo"); err == nil {
		return l
	}
	return time.UTC
}()

// savedView is a report reopened on the tool page.
type savedView struct {
	ID      int64
	When    string
	Old     bool            // saved with an earlier method: the page recomputes with today's
	Data    json.RawMessage // the report, for zonas.js
	Created time.Time
}

type historyView struct {
	Rows  []histRow
	Trend bool // two or more reports: the page draws LT2 over time
	Full  bool
	Max   int
}

type histRow struct {
	ID         int64
	When       string
	Date       string // yyyy-mm-dd of the race that set it (else of saving), for the trend
	LT1, LT2   string // pace per km (zonas-history.js switches to miles)
	LT1S, LT2S string // m/s, for the script
	HR1, HR2   string
	Races      int
	Best       string
	Old        bool
}

func (s *server) historyRoutes(mux *http.ServeMux) {
	signed := func(h func(http.ResponseWriter, *http.Request, string)) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			u, ok := s.auth.User(r)
			if !ok {
				if r.Method == http.MethodGet {
					http.Redirect(w, r, "/login?next="+url.QueryEscape(r.URL.Path), http.StatusFound)
					return
				}
				s.renderError(w, r, http.StatusUnauthorized)
				return
			}
			h(w, r, u.Key())
		})
	}
	mux.Handle("GET /history", signed(s.handleHistory))
	// Saving never ends on an error page: the races exist only in the visitor's tab, so every
	// refusal goes back to /save, where zonas.js restores them from sessionStorage. Never to
	// /login: the hop on to id.bolha.us would follow a form POST, which form-action blocks.
	mux.Handle("POST /history", s.auth.CSRF(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, ok := s.auth.User(r)
		if !ok {
			http.Redirect(w, r, "/save?error=session", http.StatusSeeOther)
			return
		}
		s.handleSave(w, r, u.Key())
	})))
	mux.Handle("GET /history/{id}", signed(s.handleOpen))
	mux.Handle("POST /history/{id}/delete", s.auth.CSRF(signed(s.handleDelete)))
	mux.Handle("GET /history/delete-all", signed(s.handleDeleteAllPage))
	mux.Handle("POST /history/delete-all", s.auth.CSRF(signed(s.handleDeleteAll)))
}

func (s *server) when(t time.Time, lang string) string {
	t = t.In(saoPaulo)
	if lang == "pt" {
		return t.Format("02/01/2006 15:04")
	}
	return t.Format("2006-01-02 15:04")
}

// pace is m/s as m:ss per km, rounded like zonas-calc.js's fmtPace.
func pace(speed float64) string {
	if speed <= 0 {
		return "–"
	}
	sec := int(math.Round(1000 / speed))
	return fmt.Sprintf("%d:%02d", sec/60, sec%60)
}

func (s *server) handleHistory(w http.ResponseWriter, r *http.Request, owner string) {
	rows, err := s.st.list(owner)
	if err != nil {
		log.Printf("history list: %v", err)
		s.renderError(w, r, http.StatusInternalServerError)
		return
	}
	p := s.newPage(w, r)
	p.Unitsel = true
	hv := &historyView{Max: maxReports, Full: len(rows) >= maxReports, Trend: len(rows) >= 2}
	for _, x := range rows {
		day := x.BestDate
		if day == "" {
			day = x.Created.In(saoPaulo).Format("2006-01-02")
		}
		hr := histRow{ID: x.ID, When: s.when(x.Created, p.Lang), Date: day,
			LT1: pace(x.LT1), LT2: pace(x.LT2), Races: x.Races, Best: x.BestName, Old: x.Method < methodVersion,
			LT1S: strconv.FormatFloat(x.LT1, 'f', 4, 64), LT2S: strconv.FormatFloat(x.LT2, 'f', 4, 64)}
		if x.HR1.Valid {
			hr.HR1, hr.HR2 = strconv.FormatInt(x.HR1.Int64, 10), strconv.FormatInt(x.HR2.Int64, 10)
		}
		if hr.Best == "" && x.BestDist > 0 {
			hr.Best = fmt.Sprintf("%.1f km", x.BestDist/1000)
		}
		hv.Rows = append(hv.Rows, hr)
	}
	p.Hist = hv
	q := r.URL.Query()
	switch {
	case q.Get("saved") != "":
		p.Message = p.T["h_saved"]
	case q.Get("deleted") != "":
		p.Message = p.T["h_deleted"]
	case q.Get("deleted-all") != "":
		if n, err := strconv.Atoi(q.Get("deleted-all")); err == nil && n >= 0 {
			p.Message = strings.ReplaceAll(p.T["h_deleted_all"], "{n}", strconv.Itoa(n))
			if n == 1 {
				p.Message = p.T["h_deleted_one"]
			}
		}
	case q.Get("full") != "":
		p.Message = strings.ReplaceAll(p.T["h_full"], "{n}", strconv.Itoa(maxReports))
	}
	s.render(w, http.StatusOK, "history.html", p)
}

func (s *server) handleSave(w http.ResponseWriter, r *http.Request, owner string) {
	r.Body = http.MaxBytesReader(w, r.Body, maxReportBytes*2) // the form encoding roughly doubles it
	if err := r.ParseForm(); err != nil {
		log.Printf("history save refused: form: %v", err)
		http.Redirect(w, r, "/save?error=refused", http.StatusSeeOther)
		return
	}
	rep, data, err := parseReport(strings.NewReader(r.PostFormValue("report")))
	if err != nil {
		log.Printf("history save refused: %v", err)
		http.Redirect(w, r, "/save?error=refused", http.StatusSeeOther)
		return
	}
	_, err = s.st.add(owner, s.now(), rep, data)
	switch {
	case errors.Is(err, errTooMany):
		http.Redirect(w, r, "/history?full=1", http.StatusSeeOther)
	case err != nil:
		log.Printf("history save: %v", err)
		http.Redirect(w, r, "/save?error=server", http.StatusSeeOther)
	default:
		http.Redirect(w, r, "/history?saved=1", http.StatusSeeOther)
	}
}

func reportID(r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id, err == nil && id > 0
}

func (s *server) handleOpen(w http.ResponseWriter, r *http.Request, owner string) {
	id, ok := reportID(r)
	if !ok {
		s.renderError(w, r, http.StatusNotFound)
		return
	}
	data, created, err := s.st.get(owner, id)
	if errors.Is(err, sql.ErrNoRows) {
		s.renderError(w, r, http.StatusNotFound)
		return
	}
	if err != nil {
		log.Printf("history open: %v", err)
		s.renderError(w, r, http.StatusInternalServerError)
		return
	}
	var meta struct {
		Method int `json:"method"`
	}
	_ = json.Unmarshal([]byte(data), &meta)
	p := s.newPage(w, r)
	p.Index, p.JS = true, p.T
	p.Saved = &savedView{ID: id, Data: json.RawMessage(data), Old: meta.Method < methodVersion, Created: created, When: s.when(created, p.Lang)}
	s.render(w, http.StatusOK, "index.html", p)
}

func (s *server) handleDelete(w http.ResponseWriter, r *http.Request, owner string) {
	id, ok := reportID(r)
	if !ok {
		s.renderError(w, r, http.StatusNotFound)
		return
	}
	found, err := s.st.remove(owner, id)
	if err != nil {
		log.Printf("history delete: %v", err)
		s.renderError(w, r, http.StatusInternalServerError)
		return
	}
	if !found {
		s.renderError(w, r, http.StatusNotFound)
		return
	}
	http.Redirect(w, r, "/history?deleted=1", http.StatusSeeOther)
}

func (s *server) handleDeleteAllPage(w http.ResponseWriter, r *http.Request, owner string) {
	rows, err := s.st.list(owner)
	if err != nil {
		log.Printf("history list: %v", err)
		s.renderError(w, r, http.StatusInternalServerError)
		return
	}
	p := s.newPage(w, r)
	p.Count = len(rows)
	s.render(w, http.StatusOK, "delete-all.html", p)
}

func (s *server) handleDeleteAll(w http.ResponseWriter, r *http.Request, owner string) {
	n, err := s.st.removeAll(owner)
	if err != nil {
		log.Printf("history delete all: %v", err)
		s.renderError(w, r, http.StatusInternalServerError)
		return
	}
	http.Redirect(w, r, "/history?deleted-all="+strconv.FormatInt(n, 10), http.StatusSeeOther)
}
