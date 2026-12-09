package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"strings"
	"time"
	"unicode/utf8"
)

// methodVersion is stored with each report. Bump it when zonas-calc.js changes what it
// computes, so an old report says it was made with an older method.
const methodVersion = 1

const (
	maxReportBytes = 64 << 10
	maxRaces       = 20
	maxNameRunes   = 120
)

// report is what the page sends when someone saves: the races as the page keeps them
// (numbers from the file, the visitor's edits) and the result it showed. The server never
// recomputes it; it only checks that every number is plausible (decision 0003). Unknown
// fields are refused, so nothing else (a track, a place) can ride along.
type report struct {
	Method int          `json:"method"`
	Races  []raceRecord `json:"races"`
	Result result       `json:"result"`
}

type raceRecord struct {
	ID        int      `json:"id"`
	Name      string   `json:"name"`
	Date      *float64 `json:"date"` // ms since 1970, from the file; null when it had none
	A         analysis `json:"a"`
	Distance  float64  `json:"distance"` // m
	Standard  bool     `json:"standard"`
	Confirmed bool     `json:"confirmed"`
	Other     bool     `json:"other"`
	Time      float64  `json:"time"` // s
	Trail     bool     `json:"trail"`
	Use       bool     `json:"use"`
}

type analysis struct {
	DistM      float64  `json:"distM"`
	MovingS    float64  `json:"movingS"`
	FlatRatio  float64  `json:"flatRatio"`
	Climb      float64  `json:"climb"`
	ClimbPerKm float64  `json:"climbPerKm"`
	HasEle     bool     `json:"hasEle"`
	HRSteady   *float64 `json:"hrSteady"`
	HRFlag     *string  `json:"hrFlag"`
}

type band struct {
	Speed float64 `json:"speed"`
	Lo    float64 `json:"lo"`
	Hi    float64 `json:"hi"`
}

type hrResult struct {
	LT1   float64 `json:"lt1"`
	LT2   float64 `json:"lt2"`
	LT1Lo float64 `json:"lt1lo"`
	LT1Hi float64 `json:"lt1hi"`
	LT2Lo float64 `json:"lt2lo"`
	LT2Hi float64 `json:"lt2hi"`
	N     int     `json:"n"`
}

type result struct {
	LT1  band      `json:"lt1"`
	LT2  band      `json:"lt2"`
	HR   *hrResult `json:"hr"`
	Best *int      `json:"best"` // the race id that set the zones
}

var errReport = errors.New("report")

func bad(format string, a ...any) error {
	return fmt.Errorf("%w: %s", errReport, fmt.Sprintf(format, a...))
}

// parseReport decodes and checks a report. The error text is for the log, never the page.
func parseReport(r io.Reader) (report, []byte, error) {
	var rep report
	raw, err := io.ReadAll(io.LimitReader(r, maxReportBytes+1))
	if err != nil {
		return rep, nil, err
	}
	if len(raw) > maxReportBytes {
		return rep, nil, bad("larger than %d bytes", maxReportBytes)
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&rep); err != nil {
		return rep, nil, bad("json: %v", err)
	}
	if dec.More() {
		return rep, nil, bad("trailing data")
	}
	if err := rep.check(); err != nil {
		return rep, nil, err
	}
	clean, err := json.Marshal(rep) // only the known fields, re-encoded
	return rep, clean, err
}

func in(x, lo, hi float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) && x >= lo && x <= hi }

// Plausible ranges, wide on purpose: they only stop nonsense, never a real runner.
const (
	minSpeed, maxSpeed = 0.5, 10.0 // m/s: 33 min/km to 1:40 min/km
	minHR, maxHR       = 40.0, 240.0
)

func (rep *report) check() error {
	if rep.Method < 1 || rep.Method > methodVersion {
		return bad("method %d", rep.Method)
	}
	if len(rep.Races) == 0 || len(rep.Races) > maxRaces {
		return bad("%d races", len(rep.Races))
	}
	ids := map[int]bool{}
	for i := range rep.Races {
		rc := &rep.Races[i]
		if rc.ID < 1 || ids[rc.ID] {
			return bad("race id %d", rc.ID)
		}
		ids[rc.ID] = true
		rc.Name = strings.TrimSpace(strings.Map(func(r rune) rune {
			if r < 0x20 || r == 0x7f {
				return -1
			}
			return r
		}, rc.Name))
		if !utf8.ValidString(rc.Name) || utf8.RuneCountInString(rc.Name) > maxNameRunes {
			return bad("race name")
		}
		if rc.Date != nil && !in(*rc.Date, 0, 4102444800000) { // until 2100
			return bad("race date")
		}
		if !in(rc.Distance, 100, 400000) || !in(rc.Time, 10, 7*86400) {
			return bad("race distance or time")
		}
		a := rc.A
		if !in(a.DistM, 0, 500000) || !in(a.MovingS, 0, 7*86400) || !in(a.FlatRatio, 0.3, 3) ||
			!in(a.Climb, 0, 20000) || !in(a.ClimbPerKm, 0, 1000) {
			return bad("race analysis")
		}
		if a.HRSteady != nil && !in(*a.HRSteady, minHR, maxHR) {
			return bad("race heart rate")
		}
		if a.HRFlag != nil && *a.HRFlag != "none" && *a.HRFlag != "gaps" {
			return bad("race heart-rate flag")
		}
	}
	res := rep.Result
	for _, b := range []band{res.LT1, res.LT2} {
		if !in(b.Speed, minSpeed, maxSpeed) || !in(b.Lo, minSpeed, maxSpeed) || !in(b.Hi, minSpeed, maxSpeed) ||
			b.Lo > b.Speed || b.Speed > b.Hi {
			return bad("result band")
		}
	}
	if res.LT1.Speed >= res.LT2.Speed {
		return bad("LT1 not slower than LT2")
	}
	if h := res.HR; h != nil {
		for _, x := range []float64{h.LT1, h.LT2, h.LT1Lo, h.LT1Hi, h.LT2Lo, h.LT2Hi} {
			if !in(x, minHR, maxHR) {
				return bad("result heart rate")
			}
		}
		if h.LT1 >= h.LT2 || h.N < 1 || h.N > maxRaces {
			return bad("result heart rate order")
		}
	}
	if res.Best != nil && !ids[*res.Best] {
		return bad("best race")
	}
	return nil
}

// best is the name, distance and day of the race that set the zones, for the list and
// the trend (a report saved today about a race from March belongs in March).
func (rep report) best() (name string, dist float64, day string) {
	if rep.Result.Best == nil {
		return "", 0, ""
	}
	for _, rc := range rep.Races {
		if rc.ID == *rep.Result.Best {
			if rc.Date != nil {
				day = time.UnixMilli(int64(*rc.Date)).In(saoPaulo).Format("2006-01-02")
			}
			return rc.Name, rc.Distance, day
		}
	}
	return "", 0, ""
}
