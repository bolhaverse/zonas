// zonas.js: the page. Reads race files in the browser (nothing is uploaded), keeps
// the list of races, and draws the results. Arithmetic: zonas-calc.js.
import { parseTrack } from './zonas-track.js';
import {
  analyze, snapDistance, zones, paceS, fmtPace, fmtTime, parseTime, lactate, STANDARD, TRAIL_RE,
} from './zonas-calc.js';

const T = JSON.parse(document.getElementById('zonas-t').textContent);
const LANG = document.documentElement.lang || 'pt';
const MAX_FILE = 50 * 1024 * 1024;
const $ = (id) => document.getElementById(id);
const t = (key, vars = {}) => (T[key] || key).replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
const num = (x, d = 0) => x.toLocaleString(LANG === 'pt' ? 'pt-BR' : 'en', { minimumFractionDigits: d, maximumFractionDigits: d });

let unit = localStorage.getItem('zonas-unit') === 'mi' ? 'mi' : 'km';
let races = [];
let nextId = 1;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null) e.append(kid);
  return e;
}

const pace = (speed) => fmtPace(paceS(speed, unit));
const uLabel = () => t(unit);

// ---- files ---------------------------------------------------------------

async function addFiles(files) {
  const errors = [];
  $('drop-title').textContent = t('reading');
  for (const f of files) {
    if (f.size > MAX_FILE) { errors.push(t('err_big', { name: f.name })); continue; }
    try {
      const track = parseTrack(await f.text());
      const a = analyze(track.points);
      const name = track.name || f.name.replace(/\.[^.]+$/, '') || t('untitled');
      const snap = snapDistance(a.distM, name);
      races.push({
        id: nextId++, name, date: track.start, a,
        distance: snap.distance, standard: snap.standard, confirmed: false, other: !snap.standard,
        time: Math.round(a.movingS), trail: TRAIL_RE.test(name), use: true,
      });
    } catch (e) {
      const key = { sport: 'err_sport', short: 'err_short' }[e.message] || 'err_format';
      errors.push(t(key, { name: f.name }));
    }
  }
  $('drop-title').textContent = t(races.length ? 'add_more' : 'drop_title');
  const box = $('file-errors');
  box.replaceChildren(...errors.map((m) => el('span', { text: m })));
  box.hidden = !errors.length;
  render();
}

// ---- race cards ------------------------------------------------------------

const DIST_LABEL = { 1500: '1500 m', 1609.34: '1 mi', 3000: '3000 m', 5000: '5 km', 10000: '10 km', 15000: '15 km', 16093.4: '10 mi', 21097.5: 'half', 42195: 'marathon' };
function distLabel(d) {
  const l = DIST_LABEL[d];
  return l === 'half' ? t('d_half') : l === 'marathon' ? t('d_marathon') : l;
}

function raceFlags(r) {
  const f = [];
  const min = r.time / 60;
  if (r.trail) f.push(t('flag_trail'));
  if (r.a.hasEle && r.a.climbPerKm > 25) f.push(t('flag_hilly'));
  if (!r.a.hasEle) f.push(t('flag_noele'));
  if (min > 210) f.push(t('flag_long')); else if (min > 100) f.push(t('flag_over'));
  if (min < 5) f.push(t('flag_short'));
  const off = Math.abs(r.a.distM - r.distance) / r.distance;
  if (off > 0.03) f.push(t('flag_gps', { d: num(r.a.distM / 1000, 2), x: num(off * 100) }));
  if (!r.standard && !r.confirmed) f.push(t('flag_nonstd'));
  if (r.a.hrFlag === 'gaps') f.push(t('flag_hrgaps'));
  if (r.a.hrFlag === 'none') f.push(t('flag_nohr'));
  const ratio = r.time / r.a.movingS;
  if (ratio < 0.85 || ratio > 1.25) f.push(t('flag_time'));
  return f;
}

function asCalc(r) {
  return {
    id: r.id, use: r.use, trail: r.trail, distance: r.distance, standard: r.standard, confirmed: r.confirmed,
    time: r.time, flatRatio: r.a.flatRatio, hrSteady: r.a.hrSteady, movingS: r.a.movingS, date: r.date,
  };
}

function raceCard(r, bestId) {
  const id = `r${r.id}`;
  const date = r.date ? new Date(r.date).toLocaleDateString(LANG === 'pt' ? 'pt-BR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const head = el('div', { class: 'race-head' },
    el('div', {},
      el('h3', { class: 'race-name', text: r.name }),
      el('p', { class: 'small' },
        [date, t('measured', { d: num(r.a.distM / 1000, 2), c: num(r.a.climb) })].filter(Boolean).join(' · '),
        r.id === bestId ? el('span', { class: 'pill accent best', text: t('sets_zones') }) : null)),
    el('button', { type: 'button', class: 'icon', 'aria-label': t('race_remove', { name: r.name }), 'data-remove': r.id, text: '×' }));

  const sel = el('select', { id: `${id}-d` },
    STANDARD.map((d) => el('option', { value: String(d), selected: !r.other && d === r.distance, text: distLabel(d) })),
    el('option', { value: 'other', selected: r.other, text: t('other') }));
  sel.addEventListener('change', () => {
    r.other = sel.value === 'other';
    if (!r.other) { r.distance = Number(sel.value); r.standard = true; r.confirmed = true; }
    render();
  });
  const fields = [el('label', { class: 'field' }, el('span', { text: t('race_distance') }), sel)];
  if (r.other) {
    const km = el('input', { id: `${id}-km`, type: 'number', min: '0.8', max: '200', step: '0.01', inputmode: 'decimal', value: String(Math.round(r.distance / 10) / 100) });
    km.addEventListener('change', () => {
      const v = Number(km.value);
      if (v >= 0.8 && v <= 200) { r.distance = v * 1000; r.standard = false; r.confirmed = true; km.removeAttribute('aria-invalid'); render(); } else km.setAttribute('aria-invalid', 'true');
    });
    fields.push(el('label', { class: 'field' }, el('span', { text: t('other_km') }), km));
    if (!r.confirmed) {
      const ok = el('button', { type: 'button', class: 'btn secondary confirm', id: `${id}-ok`, text: t('confirm_km', { d: num(r.distance / 1000, 2) }) });
      ok.addEventListener('click', () => { r.confirmed = true; render(); });
      fields.push(ok);
    }
  }
  const time = el('input', { id: `${id}-t`, type: 'text', inputmode: 'numeric', autocomplete: 'off', spellcheck: 'false', value: fmtTime(r.time) });
  time.addEventListener('change', () => {
    const s = parseTime(time.value);
    if (s && s > 120) { r.time = s; time.removeAttribute('aria-invalid'); render(); } else time.setAttribute('aria-invalid', 'true');
  });
  fields.push(el('label', { class: 'field' }, el('span', { text: t('race_time') }), time));
  const check = (key, prop) => {
    const c = el('input', { type: 'checkbox', id: `${id}-${prop}`, checked: r[prop] });
    c.addEventListener('change', () => { r[prop] = c.checked; render(); });
    return el('label', { class: 'check' }, c, el('span', { text: t(key) }));
  };
  fields.push(check('race_trail', 'trail'), check('race_use', 'use'));

  const flat = r.time * r.a.flatRatio;
  const facts = [
    el('span', {}, `${t('pace')} `, el('strong', { text: pace(r.distance / r.time) })),
    el('span', {}, `${t('flat')} `, el('strong', { text: pace(r.distance / flat) })),
  ];
  if (r.a.hrSteady) facts.push(el('span', {}, `${t('hr')} `, el('strong', { text: num(r.a.hrSteady) })));
  const alone = zones([{ ...asCalc(r), use: true }]);
  if (!alone.error) facts.push(el('span', { class: 'dim', text: t('alone', { p: pace(alone.lt2.speed) }) }));
  const flags = raceFlags(r);
  return el('article', { class: `card race${r.use ? '' : ' off'}` }, head,
    el('div', { class: 'race-fields' }, fields),
    el('p', { class: 'race-facts' }, facts),
    flags.length ? el('ul', { class: 'flags' }, flags.map((x) => el('li', { text: x }))) : null);
}

// ---- results ---------------------------------------------------------------

function setText(id, text) { $(id).textContent = text; }

function renderResults(z) {
  $('results').hidden = !races.length;
  if (!races.length) return;
  const err = $('zone-error');
  if (z.error) {
    err.textContent = z.error === 'none' ? t('zerr_nothing') : t(`zerr_${z.error}`);
    err.hidden = false; $('zone-out').hidden = true;
    return;
  }
  err.hidden = true; $('zone-out').hidden = false;
  const { lt1, lt2, hr } = z;
  setText('lt1-pace', pace(lt1.speed));
  setText('lt2-pace', pace(lt2.speed));
  for (const id of ['lt1-pace-lab', 'lt2-pace-lab']) setText(id, t('per_unit', { u: uLabel() }));
  setText('lt1-pace-band', t('likely', { a: pace(lt1.lo), b: pace(lt1.hi) }));
  setText('lt2-pace-band', t('likely', { a: pace(lt2.lo), b: pace(lt2.hi) }));
  $('lt1-hr-tile').hidden = $('lt2-hr-tile').hidden = !hr;
  if (hr) {
    setText('lt1-hr', num(hr.lt1)); setText('lt2-hr', num(hr.lt2));
    setText('lt1-hr-band', t('likely', { a: num(hr.lt1lo), b: num(hr.lt1hi) }));
    setText('lt2-hr-band', t('likely', { a: num(hr.lt2lo), b: num(hr.lt2hi) }));
    setText('hr-from', t('hr_from', { n: hr.n }));
  } else setText('hr-from', t('hr_none'));
  $('notes').replaceChildren(...z.notes.map((n) => el('li', { text: t(`note_${n}`) })));

  const u = uLabel();
  setText('z-easy-hr', hr ? t('under', { x: `${num(hr.lt1)} bpm` }) : '');
  setText('z-thr-hr', hr ? `${num(hr.lt1)}–${num(hr.lt2)} bpm` : '');
  setText('z-hard-hr', hr ? t('over', { x: `${num(hr.lt2)} bpm` }) : '');
  setText('z-easy-pace', t('slower', { p: pace(lt1.speed), u }));
  setText('z-thr-pace', t('between', { a: pace(lt1.speed), b: pace(lt2.speed), u }));
  setText('z-hard-pace', t('faster', { p: pace(lt2.speed), u }));

  setText('th-pace', t('th_pace', { u }));
  $('int-body').replaceChildren(...z.intervals.map((it) => {
    const a = pace(it.slow), b = pace(it.fast);
    const rest = it.rest[0] === it.rest[1] ? t('rest_fmt', { a: it.rest[0] }) : t('rest_range', { a: it.rest[0], b: it.rest[1] });
    return el('tr', {}, el('th', { scope: 'row', text: t('min_fmt', { n: it.min }) }), el('td', { text: rest }),
      el('td', { class: 'num', text: a === b ? a : `${a}–${b}` }));
  }));
  drawCurve(z);
}

function copyZones(z) {
  const u = uLabel();
  const hr = z.hr;
  const text = t('copy_text', {
    lt1: pace(z.lt1.speed), lt2: pace(z.lt2.speed), u,
    hr1: hr ? t('copy_hr_under', { x: num(hr.lt1) }) : '',
    hr12: hr ? t('copy_hr_range', { a: num(hr.lt1), b: num(hr.lt2) }) : '',
    hr2: hr ? t('copy_hr_over', { x: num(hr.lt2) }) : '',
  });
  navigator.clipboard.writeText(text).then(() => {
    const b = $('copy');
    b.textContent = t('copied');
    setTimeout(() => { b.textContent = t('copy'); }, 1800);
  });
}

// ---- the curve -------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, text) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

function drawCurve(z) {
  const W = 760, H = 300, L = 46, Rm = 18, Tp = 54, B = 34;
  const M = z.lt2.speed, a = z.lt1.speed;
  const pool = races.filter((r) => r.use);
  const raceSpeeds = pool.map((r) => r.distance / (r.time * r.a.flatRatio));
  const x0 = Math.min(0.72 * M, z.lt1.lo * 0.97), x1 = Math.max(1.12 * M, ...raceSpeeds.map((v) => v * 1.03));
  const yv = (v) => lactate(v, a, M) ** 0.7;
  const yMax = yv(x1) * 1.08;
  const X = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - Rm);
  const Y = (v) => H - B - (yv(v) / yMax) * (H - B - Tp);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': t('chart_label', { a: pace(a), b: pace(M), u: uLabel() }) });

  // bands where each boundary likely sits
  for (const [cls, lo, hi] of [['band-lt1', z.lt1.lo, z.lt1.hi], ['band-lt2', z.lt2.lo, z.lt2.hi]]) {
    svg.append(s('rect', { class: cls, x: X(lo), y: Tp - 6, width: Math.max(2, X(hi) - X(lo)), height: H - B - Tp + 6, rx: 6 }));
  }
  // axes and pace ticks (every 30 s per unit, slower on the left)
  svg.append(s('line', { class: 'axis', x1: L, y1: H - B, x2: W - Rm, y2: H - B }));
  const unitM = unit === 'mi' ? 1609.344 : 1000;
  const slow = Math.ceil(unitM / x0 / 30) * 30, fast = Math.floor(unitM / x1 / 30) * 30;
  for (let p = slow; p >= fast; p -= 30) {
    const v = unitM / p;
    if (v < x0 || v > x1) continue;
    svg.append(s('text', { class: 'tick', x: X(v), y: H - B + 20, 'text-anchor': 'middle' }, fmtPace(p)));
  }
  svg.append(s('text', { class: 'tick axis-lab', x: 14, y: (H - B + Tp) / 2, transform: `rotate(-90 14 ${(H - B + Tp) / 2})`, 'text-anchor': 'middle' }, `${t('axis_lactate')} →`));

  // the curve, one stroke per zone
  const seg = (from, to, cls) => {
    const pts = [];
    for (let k = 0; k <= 60; k++) { const v = from + ((to - from) * k) / 60; pts.push(`${X(v).toFixed(1)},${Y(v).toFixed(1)}`); }
    svg.append(s('polyline', { class: `curve-line ${cls}`, points: pts.join(' ') }));
  };
  seg(x0, a, 'c-easy'); seg(a, M, 'c-thr'); seg(M, x1, 'c-hard');

  // the two boundaries
  for (const [v, name, cls] of [[a, 'LT1', 'm-lt1'], [M, 'LT2', 'm-lt2']]) {
    svg.append(s('line', { class: 'mark-line', x1: X(v), y1: Tp - 6, x2: X(v), y2: H - B }));
    svg.append(s('circle', { class: `mark ${cls}`, cx: X(v), cy: Y(v), r: 6 }));
    svg.append(s('text', { class: 'mark-lab', x: X(v), y: Tp - 30, 'text-anchor': 'middle' }, name));
    svg.append(s('text', { class: 'mark-val', x: X(v), y: Tp - 13, 'text-anchor': 'middle' }, `${pace(v)} /${uLabel()}`));
  }
  // races
  // races that sit close on the curve get their labels stacked, so they never overlap
  const placed = [];
  pool.map((r, k) => ({ r, v: raceSpeeds[k] }))
    .filter(({ v }) => v >= x0 && v <= x1)
    .sort((a, b) => b.v - a.v)
    .forEach(({ r, v }) => {
      const x = X(v);
      const lane = placed.filter((px) => Math.abs(px - x) < 110).length;
      placed.push(x);
      svg.append(s('circle', { class: 'race-dot', cx: x, cy: Y(v), r: 5 }));
      svg.append(s('text', { class: 'race-lab', x: x - 8, y: Y(v) - 10 - 16 * lane, 'text-anchor': 'end' }, distLabel(r.distance) || `${num(r.distance / 1000, 1)} km`));
    });

  // hover: a guide line and a label with pace and zone
  const guide = s('line', { class: 'guide', y1: Tp - 6, y2: H - B, visibility: 'hidden' });
  const dot = s('circle', { class: 'guide-dot', r: 5, visibility: 'hidden' });
  const tip = s('text', { class: 'tip', y: H - B - 8, visibility: 'hidden' });
  svg.append(guide, dot, tip);
  const hit = s('rect', { class: 'hit', x: L, y: Tp - 6, width: W - L - Rm, height: H - B - Tp + 6 });
  svg.append(hit);
  const move = (ev) => {
    const box = svg.getBoundingClientRect();
    const px = ((ev.clientX - box.left) / box.width) * W;
    const v = Math.min(x1, Math.max(x0, x0 + ((px - L) / (W - L - Rm)) * (x1 - x0)));
    const zone = v < a ? t('z_easy') : v <= M ? t('z_thr') : t('z_hard');
    for (const e of [guide, dot, tip]) e.setAttribute('visibility', 'visible');
    guide.setAttribute('x1', X(v)); guide.setAttribute('x2', X(v));
    dot.setAttribute('cx', X(v)); dot.setAttribute('cy', Y(v));
    tip.setAttribute('x', X(v) + (X(v) > W / 2 ? -10 : 10));
    tip.setAttribute('text-anchor', X(v) > W / 2 ? 'end' : 'start');
    tip.textContent = t('tip', { p: pace(v), u: uLabel(), zone });
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', () => { for (const e of [guide, dot, tip]) e.setAttribute('visibility', 'hidden'); });
  $('chart').replaceChildren(svg);
}

// ---- wiring ----------------------------------------------------------------

let last = null;
function render() {
  const z = zones(races.map(asCalc));
  last = z;
  const focused = document.activeElement?.id; // the cards are rebuilt: keep keyboard focus
  $('race-list').replaceChildren(...races.map((r) => raceCard(r, z.best?.id)));
  if (focused && document.activeElement?.id !== focused) document.getElementById(focused)?.focus();
  renderResults(z);
}

function setUnit(u) {
  unit = u;
  localStorage.setItem('zonas-unit', u);
  for (const b of document.querySelectorAll('#unitsel [data-unit]')) b.setAttribute('aria-pressed', String(b.dataset.unit === u));
  render();
}

const unitsel = $('unitsel');
unitsel.hidden = false;
unitsel.addEventListener('click', (e) => { const b = e.target.closest('[data-unit]'); if (b) setUnit(b.dataset.unit); });
for (const b of unitsel.querySelectorAll('[data-unit]')) b.setAttribute('aria-pressed', String(b.dataset.unit === unit));

$('files').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); });
$('race-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-remove]');
  if (!b) return;
  races = races.filter((r) => r.id !== Number(b.dataset.remove));
  if (!races.length) $('drop-title').textContent = t('drop_title');
  render();
});
$('copy').addEventListener('click', () => { if (last && !last.error) copyZones(last); });
render();
