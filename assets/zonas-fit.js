// zonas-fit.js: reads a FIT activity file (Garmin, Coros, Suunto, Wahoo...) into the same
// points as zonas-track.js, in the browser. No DOM, no dependencies: only the parts of the
// FIT protocol a running file uses. The file never leaves the browser.
//
// Messages read: record (20) for the points, session (18) and sport (12) for the sport,
// file_id (0) for the start when no record has a timestamp. Everything else is skipped by size.

const FIT_EPOCH_MS = 631065600000; // 1989-12-31T00:00:00Z, FIT's zero
const SEMI = 180 / 2 ** 31; // semicircles -> degrees

// FIT sport enum -> a word zonas-track's sport check understands.
const SPORTS = {
  1: 'running', 2: 'cycling', 3: 'transition', 4: 'fitness equipment', 5: 'swimming',
  11: 'walking', 12: 'cross country skiing', 13: 'alpine skiing', 14: 'snowboarding',
  15: 'rowing', 17: 'hiking', 19: 'paddling', 21: 'e-biking', 37: 'stand up paddleboarding',
  41: 'kayaking', 43: 'rafting',
};

// base type (low 5 bits) -> size in bytes
const TYPE_SIZE = { 0: 1, 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 7: 1, 8: 4, 9: 8, 10: 1, 11: 2, 12: 4, 13: 1 };

// base type -> reader; invalid values come back as null.
function reader(type, little) {
  switch (type & 0x1f) {
    case 0x00: case 0x02: case 0x0a: case 0x0d: // enum, uint8, uint8z, byte
      return (v, o) => { const x = v.getUint8(o); return x === 0xff || ((type & 0x1f) === 0x0a && x === 0) ? null : x; };
    case 0x01: return (v, o) => { const x = v.getInt8(o); return x === 0x7f ? null : x; };
    case 0x03: return (v, o) => { const x = v.getInt16(o, little); return x === 0x7fff ? null : x; };
    case 0x04: case 0x0b:
      return (v, o) => { const x = v.getUint16(o, little); return x === 0xffff || ((type & 0x1f) === 0x0b && x === 0) ? null : x; };
    case 0x05: return (v, o) => { const x = v.getInt32(o, little); return x === 0x7fffffff ? null : x; };
    case 0x06: case 0x0c:
      return (v, o) => { const x = v.getUint32(o, little); return x === 0xffffffff || ((type & 0x1f) === 0x0c && x === 0) ? null : x; };
    case 0x08: return (v, o) => { const x = v.getFloat32(o, little); return Number.isFinite(x) ? x : null; };
    case 0x09: return (v, o) => { const x = v.getFloat64(o, little); return Number.isFinite(x) ? x : null; };
    case 0x07: return (v, o, size) => { // string, NUL-terminated inside its size
      const bytes = new Uint8Array(v.buffer, v.byteOffset + o, size);
      const end = bytes.indexOf(0);
      return new TextDecoder().decode(end < 0 ? bytes : bytes.subarray(0, end)) || null;
    };
    default: return null; // 64-bit and unknown types: not needed here, skipped by size
  }
}

// isFit(ArrayBuffer) -> true when the header carries the ".FIT" signature.
export function isFit(buf) {
  if (buf.byteLength < 12) return false;
  const b = new Uint8Array(buf, 8, 4);
  return b[0] === 0x2e && b[1] === 0x46 && b[2] === 0x49 && b[3] === 0x54;
}

// parseFit(ArrayBuffer) -> { name, type, start (ms), points: [{lat, lon, ele, t, hr, dist}] }
// Throws Error('format') for anything that is not a readable FIT activity, Error('sport') for
// another sport (the same contract as parseTrack).
export function parseFit(buf) {
  if (!isFit(buf)) throw new Error('format');
  const v = new DataView(buf);
  const headerSize = v.getUint8(0);
  const dataSize = v.getUint32(4, true);
  if (headerSize < 12 || headerSize + dataSize > buf.byteLength) throw new Error('format');

  const defs = new Map(); // local message type -> definition
  const points = [];
  let sport = null, subName = '', created = null, lastTs = null;
  let o = headerSize;
  const end = headerSize + dataSize;

  try {
    while (o < end) {
      const h = v.getUint8(o++);
      let local, ts = null;
      if (h & 0x80) { // compressed timestamp header: 5-bit offset on the last full timestamp
        local = (h >> 5) & 0x03;
        if (lastTs != null) {
          const off = h & 0x1f;
          ts = (lastTs & ~0x1f) + off + (off < (lastTs & 0x1f) ? 0x20 : 0);
          lastTs = ts;
        }
      } else if (h & 0x40) { // definition message
        local = h & 0x0f;
        const little = v.getUint8(o + 1) === 0;
        const global = v.getUint16(o + 2, little);
        const n = v.getUint8(o + 4);
        o += 5;
        const fields = [];
        for (let i = 0; i < n; i++, o += 3) {
          const size = v.getUint8(o + 1), type = v.getUint8(o + 2);
          const natural = TYPE_SIZE[type & 0x1f];
          // a field smaller than its own type is malformed: skip it by size, never read past it
          fields.push({ num: v.getUint8(o), size, read: natural && size >= natural ? reader(type, little) : null });
        }
        let devSize = 0;
        if (h & 0x20) { // developer fields: only their sizes matter
          const nd = v.getUint8(o++);
          for (let i = 0; i < nd; i++, o += 3) devSize += v.getUint8(o + 1);
        }
        defs.set(local, { global, fields, devSize });
        continue;
      } else {
        local = h & 0x0f;
      }

      const def = defs.get(local);
      if (!def) throw new Error('format');
      const f = {};
      for (const fd of def.fields) {
        if (fd.read) {
          const one = fd.read.length === 3 ? fd.read(v, o, fd.size) : fd.read(v, o);
          // arrays (size > type size) keep the first element, enough for these fields
          f[fd.num] = one;
        }
        o += fd.size;
      }
      o += def.devSize;
      if (f[253] != null) { ts = f[253]; lastTs = ts; }

      if (def.global === 20) { // record
        const alt = f[78] != null ? f[78] : f[2]; // enhanced_altitude, else altitude
        points.push({
          lat: f[0] != null ? f[0] * SEMI : null,
          lon: f[1] != null ? f[1] * SEMI : null,
          ele: alt != null ? alt / 5 - 500 : null,
          t: ts != null ? FIT_EPOCH_MS + ts * 1000 : null,
          hr: f[3] != null && f[3] > 0 ? f[3] : null,
          dist: f[5] != null ? f[5] / 100 : null,
        });
      } else if (def.global === 18 && f[5] != null) { // session
        sport = f[5];
      } else if (def.global === 12) { // sport
        if (sport == null && f[0] != null) sport = f[0];
        if (typeof f[3] === 'string') subName = f[3];
      } else if (def.global === 0 && f[4] != null) { // file_id.time_created
        created = FIT_EPOCH_MS + f[4] * 1000;
      }
    }
  } catch (e) {
    if (e.message === 'format') throw e;
    throw new Error('format'); // RangeError from a truncated or broken file
  }

  if (points.length < 2) throw new Error('format');
  const type = sport == null ? '' : SPORTS[sport] || '';
  if (sport != null && sport !== 1 && type) throw new Error('sport');
  return { name: subName, type, start: points.find((p) => p.t)?.t ?? created, points };
}
