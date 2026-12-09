// zonas-history.js: the history page. The server writes paces per km; this switches them to
// miles when the visitor picked min/mi, and draws LT1 and LT2 over time.
import { paceS, fmtPace } from './zonas-calc.js';

let unit = localStorage.getItem('zonas-unit') === 'mi' ? 'mi' : 'km';
const SVG = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, text) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};

function paces() {
  for (const p of document.querySelectorAll('.pace[data-speed]')) p.textContent = fmtPace(paceS(Number(p.dataset.speed), unit));
  for (const u of document.querySelectorAll('#hist .u')) u.textContent = `/${unit}`;
}

function trend() {
  const box = document.getElementById('trend');
  if (!box) return;
  const rows = [...document.querySelectorAll('#hist tbody tr')].reverse() // oldest first
    .map((r) => ({ date: r.dataset.date, lt1: Number(r.dataset.lt1), lt2: Number(r.dataset.lt2) }))
    .sort((a, b) => a.date.localeCompare(b.date)); // by the race's day, not the day it was saved
  if (rows.length < 2) return;
  // drawn at the box's own width, so the labels keep their size on a phone
  const W = Math.round(Math.min(760, Math.max(300, box.clientWidth || 760))), H = W < 500 ? 220 : 260, L = 64, R = 20, T = 18, B = 40;
  const ps = rows.flatMap((r) => [paceS(r.lt1, unit), paceS(r.lt2, unit)]);
  let lo = Math.min(...ps), hi = Math.max(...ps);
  const pad = Math.max(10, (hi - lo) * 0.12);
  lo -= pad; hi += pad;
  // faster (smaller seconds) is up
  const X = (i) => L + (rows.length === 1 ? 0 : (i * (W - L - R)) / (rows.length - 1));
  const Y = (sec) => T + ((sec - lo) / (hi - lo)) * (H - T - B);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': box.closest('section').querySelector('h2').textContent });
  svg.append(s('line', { class: 'axis', x1: L, x2: W - R, y1: H - B, y2: H - B }));
  const step = (hi - lo) > 180 ? 60 : 30;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    svg.append(s('line', { class: 'grid', x1: L, x2: W - R, y1: Y(v), y2: Y(v) }));
    svg.append(s('text', { class: 'tick', x: L - 10, y: Y(v) + 4, 'text-anchor': 'end' }, fmtPace(v)));
  }
  const every = Math.ceil(rows.length / (W < 500 ? 3 : 6));
  rows.forEach((r, i) => {
    if (i % every === 0 || i === rows.length - 1) {
      const anchor = i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle';
      svg.append(s('text', { class: 'tick', x: X(i), y: H - B + 22, 'text-anchor': anchor }, r.date.split('-').reverse().join('/')));
    }
  });
  for (const [key, cls, name] of [['lt1', 'c-easy', 'LT1'], ['lt2', 'c-thr', 'LT2']]) {
    const d = rows.map((r, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(paceS(r[key], unit)).toFixed(1)}`).join(' ');
    svg.append(s('path', { class: `curve-line ${cls}`, d }));
    rows.forEach((r, i) => {
      const dot = s('circle', { class: `trend-dot ${cls}`, cx: X(i), cy: Y(paceS(r[key], unit)), r: 5 });
      dot.append(s('title', {}, `${name} ${r.date}: ${fmtPace(paceS(r[key], unit))} /${unit}`));
      svg.append(dot);
    });
    const lastY = Y(paceS(rows[rows.length - 1][key], unit));
    svg.append(s('text', { class: 'mark-lab', x: W - R, y: lastY - 10, 'text-anchor': 'end' }, name));
  }
  box.replaceChildren(svg);
}

function setUnit(u) {
  unit = u;
  localStorage.setItem('zonas-unit', u);
  for (const b of document.querySelectorAll('#unitsel [data-unit]')) b.setAttribute('aria-pressed', String(b.dataset.unit === u));
  paces();
  trend();
}

const sel = document.getElementById('unitsel');
if (sel) {
  sel.hidden = false;
  sel.addEventListener('click', (e) => { const b = e.target.closest('[data-unit]'); if (b) setUnit(b.dataset.unit); });
}
setUnit(unit);
// the report reached the server: the copy kept in the tab for a refused save can go
if (new URLSearchParams(location.search).has('saved')) {
  try { sessionStorage.removeItem('zonas-pending'); } catch { /* nothing kept */ }
}
