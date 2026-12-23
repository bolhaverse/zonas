package main

import (
	"database/sql"
	"errors"
	"time"

	"gitlab.gutocarvalho.net/open/base/goweb/dbkit"
	"gitlab.gutocarvalho.net/open/base/goweb/sqlitekit"
)

// The history: one row per saved report, owned by one account. Only numbers and the race
// names the visitor typed or their files carried; never a track (decision 0003).
var schema = []string{`
CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY,
  owner       TEXT    NOT NULL,           -- auth User.Key(): provider id + the account's stable id
  created     TEXT    NOT NULL,           -- RFC 3339, UTC
  method      INTEGER NOT NULL,           -- methodVersion when it was saved
  lt1_speed   REAL    NOT NULL,           -- m/s, the snapshot shown in the list
  lt2_speed   REAL    NOT NULL,
  lt1_hr      INTEGER,                    -- bpm, NULL without heart rate
  lt2_hr      INTEGER,
  races       INTEGER NOT NULL,
  best_name   TEXT    NOT NULL DEFAULT '',
  best_dist   REAL    NOT NULL DEFAULT 0, -- m
  best_date   TEXT    NOT NULL DEFAULT '', -- yyyy-mm-dd of that race (America/Sao_Paulo), '' if the file had none
  data        TEXT    NOT NULL            -- the validated report as JSON (report)
)`,
	`CREATE INDEX IF NOT EXISTS reports_owner ON reports(owner, created)`,
}

// maxReports per account: any bolha account can write, so the table has a ceiling.
const maxReports = 300

var errTooMany = errors.New("too many reports")

// store is the history, on SQLite (one replica) or on PostgreSQL (several, decision 0004): the
// same statements on both.
type store struct{ db *sql.DB }

func (s *store) q(query string) string { return dbkit.Rebind(s.db, query) }

func openStore(path string) (*store, error) {
	db, err := sqlitekit.Open(path, false, schema...)
	if err != nil {
		return nil, err
	}
	return &store{db: db}, nil
}

func (s *store) Close() error { return s.db.Close() }

// row is a report as the history list shows it.
type row struct {
	ID       int64
	Created  time.Time
	Method   int
	LT1, LT2 float64
	HR1, HR2 sql.NullInt64
	Races    int
	BestName string
	BestDist float64
	BestDate string
}

func (s *store) add(owner string, now time.Time, rep report, data []byte) (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()         //nolint:errcheck // after Commit this is a no-op
	if dbkit.IsPostgres(s.db) { // one save at a time per person, or two replicas could pass the ceiling
		if _, err := tx.Exec(`SELECT pg_advisory_xact_lock(hashtextextended('zonas-save:' || $1, 0))`, owner); err != nil {
			return 0, err
		}
	}
	var n int
	if err := tx.QueryRow(s.q(`SELECT count(*) FROM reports WHERE owner = ?`), owner).Scan(&n); err != nil {
		return 0, err
	}
	if n >= maxReports {
		return 0, errTooMany
	}
	var hr1, hr2 sql.NullInt64
	if rep.Result.HR != nil {
		hr1 = sql.NullInt64{Int64: int64(rep.Result.HR.LT1 + 0.5), Valid: true}
		hr2 = sql.NullInt64{Int64: int64(rep.Result.HR.LT2 + 0.5), Valid: true}
	}
	name, dist, date := rep.best()
	var id int64
	err = tx.QueryRow(s.q(`INSERT INTO reports (owner, created, method, lt1_speed, lt2_speed, lt1_hr, lt2_hr, races, best_name, best_dist, best_date, data)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`),
		owner, now.UTC().Format(time.RFC3339), rep.Method, rep.Result.LT1.Speed, rep.Result.LT2.Speed, hr1, hr2,
		len(rep.Races), name, dist, date, string(data)).Scan(&id)
	if err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// list is the owner's reports, newest first.
func (s *store) list(owner string) ([]row, error) {
	rows, err := s.db.Query(s.q(`SELECT id, created, method, lt1_speed, lt2_speed, lt1_hr, lt2_hr, races, best_name, best_dist, best_date
		FROM reports WHERE owner = ? ORDER BY created DESC, id DESC`), owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []row
	for rows.Next() {
		var r row
		var created string
		if err := rows.Scan(&r.ID, &created, &r.Method, &r.LT1, &r.LT2, &r.HR1, &r.HR2, &r.Races, &r.BestName, &r.BestDist, &r.BestDate); err != nil {
			return nil, err
		}
		r.Created, _ = time.Parse(time.RFC3339, created)
		out = append(out, r)
	}
	return out, rows.Err()
}

// get is one report's JSON, only for its owner: someone else's id is sql.ErrNoRows, the
// same as an id that does not exist.
func (s *store) get(owner string, id int64) (string, time.Time, error) {
	var data, created string
	err := s.db.QueryRow(s.q(`SELECT data, created FROM reports WHERE id = ? AND owner = ?`), id, owner).Scan(&data, &created)
	t, _ := time.Parse(time.RFC3339, created)
	return data, t, err
}

// remove deletes one report of the owner; false when there was none.
func (s *store) remove(owner string, id int64) (bool, error) {
	res, err := s.db.Exec(s.q(`DELETE FROM reports WHERE id = ? AND owner = ?`), id, owner)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// removeAll deletes every report of the owner and says how many.
func (s *store) removeAll(owner string) (int64, error) {
	res, err := s.db.Exec(s.q(`DELETE FROM reports WHERE owner = ?`), owner)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}
