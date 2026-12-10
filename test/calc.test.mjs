// node --test test/ : the arithmetic against known answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zones, paceS, fmtPace, snapDistance, hrFactor, gradeCost, parseTime, fmtTime, analyze } from '../assets/zonas-calc.js';

const race = (o) => ({ use: true, trail: false, standard: true, flatRatio: 1, ...o });
const p = (s) => fmtPace(paceS(s));

test('5 km in 26:21 with 25 m of climb (flat 26:00), HR 171: the reference race, checked against the original page', () => {
  const z = zones([race({ distance: 5000, time: 1581, flatRatio: 1560 / 1581, hrSteady: 171, movingS: 1581 })]);
  assert.equal(p(z.lt2.speed), '5:36');
  assert.deepEqual([p(z.lt2.lo), p(z.lt2.hi)], ['5:46', '5:26']);
  assert.equal(p(z.lt1.speed), '6:35');
  assert.deepEqual([p(z.lt1.lo), p(z.lt1.hi)], ['7:00', '6:13']);
  assert.equal(Math.round(z.hr.lt2), 166);
  assert.deepEqual([Math.round(z.hr.lt2lo), Math.round(z.hr.lt2hi)], [160, 172]);
  assert.equal(Math.round(z.hr.lt1), 149);
  assert.deepEqual([Math.round(z.hr.lt1lo), Math.round(z.hr.lt1hi)], [142, 156]);
  assert.deepEqual(z.intervals.map((i) => `${p(i.slow)}-${p(i.fast)}`),
    ['5:23-5:17', '5:26-5:20', '5:29-5:23', '5:32-5:26', '5:36-5:29', '5:36-5:32', '5:39-5:36', '5:43-5:36']);
  assert.ok(z.notes.includes('oneRace'));
});

test('10 km in 50:00 flat, HR 165 (regression of the formulas, not checked against the original page)', () => {
  const z = zones([race({ distance: 10000, time: 3000, hrSteady: 165 })]);
  assert.equal(p(z.lt2.speed), '5:13');
  assert.equal(p(z.lt1.speed), '6:08');
  assert.equal(Math.round(z.hr.lt2), 164);
  assert.equal(Math.round(z.hr.lt1), 147);
});

test('half marathon in 1:50:00: long race, wider bands (regression of the formulas)', () => {
  const z = zones([race({ distance: 21097.5, time: 6600, hrSteady: 160 })]);
  assert.equal(p(z.lt2.speed), '5:11');
  assert.deepEqual([p(z.lt2.lo), p(z.lt2.hi)], ['5:21', '4:43']);
  assert.equal(Math.round(z.hr.lt2), 164);
  assert.equal(z.hr.lt2hi - z.hr.lt2, 12);
  assert.ok(z.notes.includes('longOnly') && z.notes.includes('hrLong'));
});

test('the best of several races sets the zones', () => {
  const z = zones([race({ distance: 5000, time: 1700 }), race({ distance: 5000, time: 1560 })]);
  assert.equal(z.best.time, 1560);
  assert.ok(!z.notes.includes('oneRace'));
});

test('errors: nothing, only trail, only long', () => {
  assert.equal(zones([]).error, 'none');
  assert.equal(zones([race({ distance: 10000, time: 3000, trail: true })]).error, 'allTrail');
  assert.equal(zones([race({ distance: 42195, time: 15000 })]).error, 'allLong');
});

test('distance snapping', () => {
  assert.deepEqual(snapDistance(5017), { distance: 5000, standard: true });
  assert.deepEqual(snapDistance(20500, 'Meia de Dourados'), { distance: 21097.5, standard: true });
  assert.deepEqual(snapDistance(7340), { distance: 7340, standard: false });
});

test('helpers', () => {
  assert.equal(gradeCost(0), 1);
  assert.ok(gradeCost(0.05) > 1 && gradeCost(-0.05) < 1);
  assert.ok(Math.abs(hrFactor(60) - 1) < 1e-9);
  assert.equal(parseTime('26:21'), 1581);
  assert.equal(parseTime('1:50:00'), 6600);
  assert.equal(parseTime('x'), null);
  assert.equal(fmtTime(6600), '1:50:00');
  assert.equal(fmtPace(paceS(1000 / 336, 'km')), '5:36');
});

test('analyze: a synthetic flat 5 km loop at 3.2 m/s with steady HR', () => {
  const pts = [];
  const t0 = Date.UTC(2026, 0, 1);
  for (let s = 0; s <= 1563; s += 2) {
    const d = 3.2 * s; // metres along a straight line north
    pts.push({ lat: d / 111195, lon: 0, ele: 100, t: t0 + s * 1000, hr: 160, dist: null });
  }
  const a = analyze(pts);
  assert.ok(Math.abs(a.distM - 5000) <= 25, `distance ${a.distM}`);
  assert.ok(Math.abs(a.movingS - 1563) < 20, `moving ${a.movingS}`);
  assert.ok(Math.abs(a.flatRatio - 1) < 1e-6);
  assert.equal(Math.round(a.hrSteady), 160);
  assert.equal(Math.round(a.climb), 0);
});

test('5 km with the flat ratio a real file gives (0.98675): 1 min reps still 5:23-5:17', () => {
  const z = zones([race({ distance: 5000, time: 1581, flatRatio: 0.9867461496868731, hrSteady: 171.008, movingS: 1580.98 })]);
  assert.equal(`${p(z.intervals[0].slow)}-${p(z.intervals[0].fast)}`, '5:23-5:17');
  assert.equal(p(z.lt2.speed), '5:36');
});

// Strix 2026-12-10: a crafted file must not freeze the tab of the person who opens it.
test('analyze: a file that claims an impossible distance is refused, at once', () => {
  const pts = [];
  const t0 = Date.UTC(2026, 0, 1);
  for (let s = 0; s < 200; s++) pts.push({ lat: null, lon: null, ele: null, t: t0 + s * 1000, hr: null, dist: s * 1e9 });
  const start = Date.now();
  assert.throws(() => analyze(pts), { message: 'format' });
  assert.ok(Date.now() - start < 500);
});

test('analyze: a long stop at one position costs linear time', () => {
  const pts = [];
  const t0 = Date.UTC(2026, 0, 1);
  for (let s = 0; s < 200000; s++) {
    const d = s < 1000 ? 3 * s : s < 199000 ? 3000 : 3000 + 3 * (s - 199000); // a 55 h stop in the middle
    pts.push({ lat: d / 111195, lon: 0, ele: 100 + (s % 2), t: t0 + s * 1000, hr: 150, dist: null });
  }
  const start = Date.now();
  analyze(pts);
  assert.ok(Date.now() - start < 2000, `${Date.now() - start} ms`);
});

test('analyze: more points than any race file are refused', () => {
  const t0 = Date.UTC(2026, 0, 1);
  const pts = Array.from({ length: 400001 }, (_, s) => ({ lat: s * 3 / 111195, lon: 0, ele: 100, t: t0 + s * 1000, hr: null, dist: null }));
  assert.throws(() => analyze(pts), { message: 'format' });
});
