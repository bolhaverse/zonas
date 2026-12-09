// zonas-track.js: reads a race file (GPX, TCX or FIT) into points, in the browser.
// The file never leaves the browser. The arithmetic is in zonas-calc.js.

import { isFit, parseFit } from './zonas-fit.js';

function num(el, name) {
  const found = el.getElementsByTagNameNS('*', name)[0];
  if (!found) return null;
  const v = Number(found.textContent);
  return found.textContent.trim() !== '' && Number.isFinite(v) ? v : null;
}

function firstText(doc, names) {
  for (const n of names) {
    const found = doc.getElementsByTagNameNS('*', n)[0];
    if (found && found.textContent.trim() !== '') return found.textContent.trim();
  }
  return '';
}

// Sports that are not running: such files are refused.
const NOT_RUN = /cycl|bike|biking|ride|swim|row|paddl|kayak|ski|walk|hik|fitness ?equipment|transition/i;

// parseTrack(xmlString) -> { name, type, start (ms), points: [{lat, lon, ele, t, hr, dist}] }
export function parseTrack(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('format');
  const points = [];
  const gpx = doc.getElementsByTagNameNS('*', 'trkpt');
  let type = '';
  if (gpx.length) {
    type = firstText(doc, ['type']);
    for (const p of gpx) {
      points.push({
        lat: Number(p.getAttribute('lat')), lon: Number(p.getAttribute('lon')),
        ele: num(p, 'ele'), t: Date.parse(firstText(p, ['time'])) || null, hr: num(p, 'hr'), dist: null,
      });
    }
  } else {
    const act = doc.getElementsByTagNameNS('*', 'Activity')[0];
    type = act ? act.getAttribute('Sport') || '' : '';
    for (const p of doc.getElementsByTagNameNS('*', 'Trackpoint')) {
      const hrEl = p.getElementsByTagNameNS('*', 'HeartRateBpm')[0];
      points.push({
        lat: num(p, 'LatitudeDegrees'), lon: num(p, 'LongitudeDegrees'), ele: num(p, 'AltitudeMeters'),
        t: Date.parse(firstText(p, ['Time'])) || null, hr: hrEl ? num(hrEl, 'Value') : null, dist: num(p, 'DistanceMeters'),
      });
    }
  }
  if (points.length < 2) throw new Error('format');
  if (type && NOT_RUN.test(type) && !/run/i.test(type)) throw new Error('sport');
  const name = firstText(doc, ['name', 'Notes']);
  return { name, type, start: points.find((p) => p.t)?.t ?? null, points };
}

// readRace(File) -> the same as parseTrack: FIT (binary, by its signature) or GPX/TCX (XML).
export async function readRace(file) {
  const buf = await file.arrayBuffer();
  if (isFit(buf)) return parseFit(buf);
  return parseTrack(new TextDecoder().decode(buf));
}
