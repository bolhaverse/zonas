// node --test test/ : the FIT reader against synthetic files built here (never a real race:
// GPS + heart rate are personal data, AGENTS.md rule 0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFit, parseFit } from '../assets/zonas-fit.js';
import { analyze } from '../assets/zonas-calc.js';

const EPOCH = 631065600; // FIT zero in unix seconds
const T0 = Date.UTC(2026, 10, 15, 10, 0, 0) / 1000 - EPOCH; // 2026-11-15 10:00:00Z in FIT time

// Minimal FIT writer: definition(local, global, fields, {big, dev}) and data(local, values).
// fields: [num, size, baseType]; values: numbers or a string, in the same order.
function fitFile(build) {
  const body = [];
  const put = (n, size, little) => {
    const b = new Uint8Array(size), v = new DataView(b.buffer);
    if (size === 1) v.setUint8(0, n & 0xff);
    else if (size === 2) v.setUint16(0, n & 0xffff, little);
    else v.setUint32(0, n >>> 0, little);
    body.push(...b);
  };
  const defs = {};
  const w = {
    def(local, global, fields, { big = false, dev = null } = {}) {
      defs[local] = { fields, little: !big, dev };
      body.push(0x40 | (dev ? 0x20 : 0) | local, 0, big ? 1 : 0);
      put(global, 2, !big);
      body.push(fields.length);
      for (const [num, size, type] of fields) body.push(num, size, type);
      if (dev) { body.push(dev.length); for (const size of dev) body.push(0, size, 0); }
    },
    data(local, values, header = local) {
      const d = defs[local];
      body.push(header);
      d.fields.forEach(([, size, type], i) => {
        const x = values[i];
        if (type === 0x07) { const s = new TextEncoder().encode(x); for (let k = 0; k < size; k++) body.push(s[k] || 0); } else put(x, size, d.little);
      });
      if (d.dev) for (const size of d.dev) for (let k = 0; k < size; k++) body.push(0xaa);
    },
  };
  build(w);
  const head = new Uint8Array(14), hv = new DataView(head.buffer);
  hv.setUint8(0, 14); hv.setUint8(1, 0x20); hv.setUint16(2, 2132, true);
  hv.setUint32(4, body.length, true); head.set([0x2e, 0x46, 0x49, 0x54], 8);
  const out = new Uint8Array(14 + body.length + 2);
  out.set(head); out.set(body, 14);
  return out.buffer;
}

const RECORD = [[253, 4, 0x86], [0, 4, 0x85], [1, 4, 0x85], [3, 1, 0x02], [5, 4, 0x86], [78, 4, 0x86]];
const deg = (d) => Math.round(d / (180 / 2 ** 31)); // degrees -> semicircles

// 600 s at 3 m/s heading north from Brasília, HR 150, 1000 m altitude.
function run(sport = 1, opts = {}) {
  return fitFile((w) => {
    w.def(0, 0, [[4, 4, 0x86]]); w.data(0, [T0]);
    w.def(1, 20, RECORD, opts);
    for (let i = 0; i < 600; i++) {
      w.data(1, [T0 + i, deg(-15.8 + (i * 3) / 111320), deg(-47.9), 150, i * 300, (1000 + 500) * 5]);
    }
    w.def(2, 18, [[5, 1, 0x00]]); w.data(2, [sport]);
  });
}

test('a running FIT: points, start, sport, and the method reads it like a GPX', () => {
  const tr = parseFit(run());
  assert.equal(tr.points.length, 600);
  assert.equal(tr.type, 'running');
  assert.equal(tr.start, (T0 + EPOCH) * 1000);
  const p = tr.points[10];
  assert.ok(Math.abs(p.lat - (-15.8 + 30 / 111320)) < 1e-6);
  assert.ok(Math.abs(p.lon - -47.9) < 1e-6);
  assert.equal(p.ele, 1000);
  assert.equal(p.hr, 150);
  assert.equal(p.dist, 30);
  assert.equal(p.t - tr.points[9].t, 1000);
  // the method sees the same race as the same points written by hand
  const plain = tr.points.map((q, i) => ({ ...q, lat: -15.8 + (i * 3) / 111320, lon: -47.9, dist: i * 3 }));
  const a = analyze(tr.points), b = analyze(plain);
  assert.ok(Math.abs(a.distM - b.distM) < 1, `distance ${a.distM} x ${b.distM}`);
  assert.ok(Math.abs(a.movingS - b.movingS) < 1, `moving ${a.movingS} x ${b.movingS}`);
});

test('big-endian definitions and developer fields are read and skipped right', () => {
  const tr = parseFit(run(1, { big: true, dev: [3, 1] }));
  assert.equal(tr.points.length, 600);
  assert.equal(tr.points[599].dist, 1797);
  assert.equal(tr.points[599].hr, 150);
});

test('compressed timestamp headers carry the time forward, across the 32 s rollover', () => {
  const buf = fitFile((w) => {
    w.def(0, 20, RECORD);
    w.data(0, [T0 + 30, deg(-15.8), deg(-47.9), 140, 0, 7500]); // a full timestamp
    w.def(1, 20, RECORD.slice(1)); // the same record without field 253
    for (const s of [31, 33, 40]) w.data(1, [deg(-15.8), deg(-47.9), 141, s * 100, 7500], 0x80 | (1 << 5) | ((T0 + s) & 0x1f));
  });
  const ts = parseFit(buf).points.map((p) => p.t / 1000 - EPOCH - T0);
  assert.deepEqual(ts, [30, 31, 33, 40]);
});

test('invalid values (no GPS, no heart rate) come back as null', () => {
  const buf = fitFile((w) => {
    w.def(0, 20, RECORD);
    for (let i = 0; i < 3; i++) w.data(0, [T0 + i, 0x7fffffff, 0x7fffffff, 0xff, i * 300, 0xffffffff]);
  });
  const p = parseFit(buf).points[1];
  assert.deepEqual([p.lat, p.lon, p.hr, p.ele, p.dist], [null, null, null, null, 3]);
});

test('another sport is refused, a generic one is accepted', () => {
  assert.throws(() => parseFit(run(2)), { message: 'sport' }); // cycling
  assert.throws(() => parseFit(run(5)), { message: 'sport' }); // swimming
  assert.equal(parseFit(run(0)).type, ''); // generic
});

test('not a FIT, a truncated one, or one without points: format', () => {
  const xml = new TextEncoder().encode('<?xml version="1.0"?><gpx></gpx>').buffer;
  assert.equal(isFit(xml), false);
  assert.throws(() => parseFit(xml), { message: 'format' });
  const whole = new Uint8Array(run());
  const cut = whole.slice(0, 600);
  new DataView(cut.buffer).setUint32(4, 600 - 14, true); // header says 586 bytes, the record is cut
  assert.throws(() => parseFit(cut.buffer), { message: 'format' });
  const header = whole.slice(0, 14);
  assert.throws(() => parseFit(header.buffer), { message: 'format' }); // data size beyond the file
  const empty = fitFile((w) => { w.def(0, 0, [[4, 4, 0x86]]); w.data(0, [T0]); });
  assert.throws(() => parseFit(empty), { message: 'format' });
});
