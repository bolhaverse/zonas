// zonas-calc.js: the arithmetic of zonas, with no DOM, so node --test can run it.
//
// The method (see the page's "How it works"):
//   1. A race file becomes moving time, distance and climb; each 25 m slice is
//      weighted by the energy cost of running its gradient (Minetti et al. 2002),
//      which gives the time the race would have taken on flat ground.
//   2. Distance + flat time give a VDOT (Daniels & Gilbert 1979), a fitness number.
//   3. LT2 (threshold) is the speed whose oxygen cost is 86% of VDOT; LT1 is 85% of
//      LT2's speed, with a band from 80% to 90%.
//   4. Heart rate: the race's steady heart rate divided by how far above or below
//      threshold a race of that length is run, then LT1 at 90% of it.
// Inspired by Göran Winblad's Zone Finder (goranwinblad.se/zonefinder).

export const STANDARD = [1500, 1609.34, 3000, 5000, 10000, 15000, 16093.4, 21097.5, 42195];
const MAX_SPEED = 6.7; // m/s: faster than this is not a run
const MAX_POINTS = 400000; // points in one file
const MAX_DIST = 400000; // m measured in one file (the longest ultras are about 250 km)
const PAUSE_SPEED = 0.5; // m/s

const R = 6371000;
function haversine(a, b) {
  const rad = Math.PI / 180;
  const s = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

// Energy cost of running on gradient i (Minetti 2002), relative to flat ground.
// Downhill keeps only part of its theoretical gain (people rarely run it that well).
export function gradeCost(i) {
  i = Math.max(-0.35, Math.min(0.35, i));
  let r = (155.4 * i ** 5 - 30.4 * i ** 4 - 43.3 * i ** 3 + 46.3 * i ** 2 + 19.5 * i + 3.6) / 3.6;
  if (r < 1) r = 1 + (r - 1) * 0.45;
  return Math.max(0.72, Math.min(2.5, r));
}

// analyze(points) -> what one file says: measured distance, moving and flat time,
// climb, steady heart rate. points: [{lat, lon, ele, t (ms), hr, dist}].
export function analyze(points) {
  // one point per timestamp, time moving forward
  const pts = [];
  for (const p of points) {
    if (p.t == null) continue;
    const last = pts[pts.length - 1];
    if (last && p.t === last.t) { for (const k in p) if (last[k] == null) last[k] = p[k]; continue; }
    if (last && (p.t < last.t || p.t - last.t > 86400000)) continue;
    if (!Number.isFinite(p.lat) && p.dist == null) continue;
    pts.push({ ...p });
  }
  if (pts.length < 30) throw new Error('short');
  // a day at one point per second is 86 400 points: far more is not a race file
  if (pts.length > MAX_POINTS) throw new Error('format');
  const steps = [];
  for (let i = 1; i < pts.length; i++) steps.push((pts[i].t - pts[i - 1].t) / 1000);
  const pauseGap = Math.max(20, 8 * median(steps));

  // cumulative moving time and distance per point
  let dist = 0, moving = 0;
  const cum = [{ d: 0, t: 0 }];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dt = steps[i - 1];
    let dd = (a.dist != null && b.dist != null && b.dist > a.dist) ? b.dist - a.dist
      : (Number.isFinite(a.lat) && Number.isFinite(b.lat) ? haversine(a, b) : 0);
    const paused = dt > pauseGap || (dt >= 5 && dd / dt < PAUSE_SPEED);
    if (!paused) { dist += dd; moving += dt; }
    cum.push({ d: dist, t: moving });
  }
  if (dist < 800 || moving < 120) throw new Error('short');
  // the 25 m marks below grow with the distance: a file that claims more than any race is refused
  if (dist > MAX_DIST) throw new Error('format');

  // elevation: forward-filled, smoothed over +-30 m of distance
  const withEle = pts.filter((p) => p.ele != null).length;
  let ele = null;
  if (withEle > pts.length * 0.8) {
    let lastE = pts.find((p) => p.ele != null).ele;
    const raw = pts.map((p) => (lastE = p.ele ?? lastE));
    // the window [lo, hi] only moves forward (cum.d never decreases): linear, with prefix sums,
    // so a long stretch at one position costs no more than any other
    const pre = [0];
    for (const e of raw) pre.push(pre[pre.length - 1] + e);
    let lo = 0, hi = 0;
    ele = raw.map((_, i) => {
      while (cum[i].d - cum[lo].d > 30) lo++;
      if (hi < i) hi = i;
      while (hi + 1 < raw.length && cum[hi + 1].d - cum[i].d <= 30) hi++;
      return (pre[hi + 1] - pre[lo]) / (hi - lo + 1);
    });
  }

  // resample every 25 m: time and elevation at each mark
  const SEG = 25;
  const marks = [];
  let j = 0;
  for (let d = 0; d <= dist; d += SEG) {
    while (j < cum.length - 2 && cum[j + 1].d < d) j++;
    const a = cum[j], b = cum[j + 1] ?? a;
    const f = b.d > a.d ? (d - a.d) / (b.d - a.d) : 0;
    marks.push({ t: a.t + f * (b.t - a.t), e: ele ? ele[j] + f * ((ele[j + 1] ?? ele[j]) - ele[j]) : null });
  }
  let flat = 0, climbM = 0;
  for (let k = 1; k < marks.length; k++) {
    const dt = marks[k].t - marks[k - 1].t;
    const de = ele ? marks[k].e - marks[k - 1].e : 0;
    if (de > 0) climbM += de;
    flat += dt / gradeCost(de / SEG);
  }
  const distM = (marks.length - 1) * SEG;
  const movingS = marks[marks.length - 1].t;

  // steady heart rate: skip the start (first 2-5 min) and the final kick (last 3%)
  let hrSteady = null;
  const withHr = pts.filter((p) => p.hr != null && p.hr > 30 && p.hr < 250);
  let jumps = 0, near = 0;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].hr == null || pts[i - 1].hr == null || steps[i - 1] > 2) continue;
    near++;
    if (Math.abs(pts[i].hr - pts[i - 1].hr) > 12) jumps++;
  }
  let hrCover = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].hr != null && steps[i - 1] <= pauseGap) hrCover += steps[i - 1];
  const hrOk = withHr.length > 0 && hrCover > 0.8 * moving && (near === 0 || jumps / near < 0.02);
  if (hrOk) {
    const from = Math.min(300, Math.max(120, 0.12 * moving)), to = 0.97 * moving;
    let s = 0, w = 0;
    for (let i = 1; i < pts.length; i++) {
      const tm = cum[i].t;
      if (tm < from || tm > to || pts[i].hr == null) continue;
      const dt = cum[i].t - cum[i - 1].t;
      s += pts[i].hr * dt; w += dt;
    }
    if (w > 30) hrSteady = s / w;
  }
  return {
    distM, movingS, flatRatio: movingS > 0 ? flat / movingS : 1, climb: climbM,
    climbPerKm: climbM / (distM / 1000), hasEle: ele != null, hrSteady,
    hrFlag: withHr.length === 0 ? 'none' : (hrOk ? null : 'gaps'),
  };
}

// snapDistance(metres, name) -> { distance, standard }
export function snapDistance(m, name = '') {
  let best = null;
  for (const s of STANDARD) if (Math.abs(m - s) / s <= 0.03 && (!best || Math.abs(m - s) < Math.abs(m - best))) best = s;
  if (best) return { distance: best, standard: true };
  const n = name.toLowerCase();
  const byName = [[/\b1500\b/, 1500], [/\b3000\b|\b3 ?k\b/, 3000], [/\b5000\b|\b5 ?k\b|parkrun/, 5000],
    [/\b10 ?000\b|\b10 ?k\b/, 10000], [/half|meia|halv/, 21097.5], [/marathon|maratona|maraton/, 42195]];
  for (const [re, d] of byName) if (re.test(n) && Math.abs(m - d) / d <= 0.08) return { distance: d, standard: true };
  return { distance: Math.round(m / 10) * 10, standard: false };
}

export const TRAIL_RE = /trail|cross|\bxc\b|montanha|mountain|ultra|serra|trilha/i;

// Daniels & Gilbert: oxygen cost of speed v (m/min) and the fraction of VO2max a
// race of t minutes is run at.
const vo2 = (v) => -4.6 + 0.182258 * v + 0.000104 * v * v;
const fracMax = (t) => 0.8 + 0.1894393 * Math.exp(-0.01152 * t) + 0.2989558 * Math.exp(-0.19326 * t);
export function vdot(distance, seconds) {
  const t = seconds / 60;
  return vo2(distance / t) / fracMax(t);
}
// speed (m/s) whose oxygen cost is a given VO2
function speedFor(o2) {
  const a = 0.000104, b = 0.182258, c = -4.6 - o2;
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a) / 60;
}
// predicted race time (s) for a distance at a given VDOT
export function predict(v, distance) {
  let lo = 60, hi = 36000;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (vdot(distance, mid) > v) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// Heart rate in a race of m minutes relative to threshold heart rate.
const HR_F = [[8, 1.05], [17, 1.045], [35, 1.025], [60, 1.0], [90, 0.985], [180, 0.95], [300, 0.92]];
export function hrFactor(m) {
  if (m <= HR_F[0][0]) return HR_F[0][1];
  for (let k = 1; k < HR_F.length; k++) {
    const [x0, y0] = HR_F[k - 1], [x1, y1] = HR_F[k];
    if (m <= x1) return y0 + (y1 - y0) * (Math.log(m / x0) / Math.log(x1 / x0));
  }
  return HR_F[HR_F.length - 1][1];
}

export const INTERVALS = [
  { min: 1, lo: 1.04, hi: 1.07, rest: [30, 30], cap: 'short' },
  { min: 2, lo: 1.03, hi: 1.05, rest: [30, 45], cap: 'short' },
  { min: 3, lo: 1.02, hi: 1.04, rest: [45, 60] },
  { min: 4, lo: 1.01, hi: 1.03, rest: [60, 60] },
  { min: 5, lo: 1.0, hi: 1.02, rest: [60, 60] },
  { min: 6, lo: 1.0, hi: 1.01, rest: [60, 60] },
  { min: 8, lo: 0.99, hi: 1.0, rest: [60, 90] },
  { min: 10, lo: 0.98, hi: 1.0, rest: [60, 90] },
];

// race: { distance, time (s, as entered), flatRatio, hrSteady, trail, use, standard,
//         confirmed, movingS, date }
// zones(races) -> { lt2, lt1, hr, intervals, notes, error, best }
export function zones(races) {
  const notes = [];
  const active = races.filter((r) => r.use);
  if (!active.length) return { error: 'none' };
  const rated = active.map((r) => {
    const flat = Math.round(r.time * (r.flatRatio ?? 1)); // whole seconds, as a race clock
    const plausible = r.time > 120 && (!r.movingS || (r.time / r.movingS >= 0.85 && r.time / r.movingS <= 1.25)) &&
      r.distance / r.time <= MAX_SPEED;
    return { ...r, flat, plausible, minutes: r.time / 60, v: vdot(r.distance, flat) };
  });
  const pace = rated.filter((r) => !r.trail && r.plausible && r.minutes >= 5 && r.minutes <= 210 &&
    (r.standard || r.confirmed));
  if (!pace.length) {
    if (rated.every((r) => r.minutes > 210)) return { error: 'allLong' };
    if (rated.every((r) => r.trail)) return { error: 'allTrail' };
    return { error: 'nothing' };
  }
  const short = pace.filter((r) => r.minutes <= 100);
  const pool = short.length ? short : pace;
  const longOnly = !short.length;
  if (longOnly) notes.push('longOnly');
  if (pool.length === 1) notes.push('oneRace');
  const best = pool.reduce((a, b) => (b.v > a.v ? b : a));
  const M = speedFor(0.86 * best.v);
  const speeds = pool.map((r) => speedFor(0.86 * r.v));
  if (pool.length > 1 && (Math.max(...speeds) / Math.min(...speeds) > 1.05)) notes.push('disagree');
  const dates = pool.map((r) => r.date).filter(Boolean);
  if (dates.length > 1 && (Math.max(...dates) - Math.min(...dates)) / 86400000 > 270) notes.push('farApart');

  const lt2 = { speed: M, lo: 0.97 * M, hi: (longOnly ? 1.1 : 1.03) * M };
  const lt1 = { speed: 0.85 * M, lo: 0.8 * M, hi: Math.min(0.9 * (longOnly ? 1.1 : 1) * M, 0.97 * M) };

  // heart rate
  const hrRaces = rated.filter((r) => r.hrSteady && r.plausible && !r.trail && r.minutes >= 8);
  const hrShort = hrRaces.filter((r) => r.minutes <= 100);
  const hrPool = hrShort.length ? hrShort : hrRaces;
  let hr = null;
  if (hrPool.length) {
    const lthr = hrPool.reduce((s, r) => s + r.hrSteady / hrFactor(r.minutes), 0) / hrPool.length;
    const w = hrShort.length ? 6 : 12;
    if (!hrShort.length) notes.push('hrLong');
    hr = { lt2: lthr, lt2lo: lthr - w, lt2hi: lthr + w, lt1: 0.9 * lthr, lt1lo: 0.86 * lthr, lt1hi: 0.94 * lthr, n: hrPool.length };
  } else notes.push('noHr');

  // threshold intervals: multiples of LT2 speed, the fast end never past race pace
  const s5 = 5000 / predict(best.v, 5000), s10 = 10000 / predict(best.v, 10000);
  const intervals = INTERVALS.map((it) => {
    const cap = it.cap === 'short' ? (s5 + s10) / 2 : s10;
    const fast = Math.min(M * it.hi, cap);
    const slow = Math.min(M * it.lo, fast);
    return { min: it.min, rest: it.rest, slow, fast };
  });
  return { lt2, lt1, hr, intervals, notes, best, pool: pool.length };
}

// pace in seconds per km (or per mile) for a speed in m/s
export const paceS = (speed, unit = 'km') => Math.round((unit === 'mi' ? 1609.344 : 1000) / speed);
export function fmtPace(s) {
  const m = Math.floor(s / 60), r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}
export function fmtTime(s) {
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}
export function parseTime(str) {
  const parts = String(str).trim().split(':').map(Number);
  if (!parts.length || parts.some((x) => !Number.isFinite(x) || x < 0)) return null;
  return parts.reduce((a, x) => a * 60 + x, 0);
}

// Simulated lactate (mmol/L) at speed v, drawn through LT1 (about 1.5) and LT2 (3.5).
// For the picture only: nothing here is measured.
export function lactate(v, a, b) {
  const k = Math.log(2.4 / 0.35) / (b - a);
  if (v <= b) return 1.1 + 2.4 * Math.exp(k * (v - b));
  const x = k * (v - b);
  return 1.1 + 2.4 * (1 + x + 0.3 * x * x);
}
