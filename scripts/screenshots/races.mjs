// Prints three saved reports (JSON strings) of made-up races, computed with the page's own math.
import { zones } from '../../assets/zonas-calc.js';
const n4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);
// synthetic races of an amateur runner improving through the year (no real file)
function race(id, name, date, distance, time, hr, climb, trail = false) {
  const other = trail;
  const distM = distance * 1.004;
  return { id, name, date: Date.parse(date), a: { distM: n4(distM), movingS: time - 4, flatRatio: n4(1 - climb / distance * 0.9), climb, climbPerKm: n4(climb / (distM / 1000)), hasEle: true, hrSteady: hr, hrFlag: null },
    distance, standard: !other, confirmed: true, other, time, trail, use: true };
}
const sets = [
  [race(1, 'Corrida de Carnaval 5K', '2026-02-15T07:00:00-03:00', 5000, 25 * 60 + 20, 174, 18), race(2, 'Volta da Lagoa 10K', '2026-03-22T07:00:00-03:00', 10000, 53 * 60 + 40, 168, 42)],
  [race(1, 'Volta da Lagoa 10K', '2026-03-22T07:00:00-03:00', 10000, 53 * 60 + 40, 168, 42), race(2, 'Corrida do Parque 10K', '2026-06-14T07:00:00-03:00', 10000, 52 * 60, 169, 30), race(3, 'Trilha da Serra 12K', '2026-05-03T07:30:00-03:00', 12000, 78 * 60, 158, 480, true)],
  [race(1, 'Corrida do Parque 10K', '2026-06-14T07:00:00-03:00', 10000, 52 * 60, 169, 30), race(2, 'Meia da Primavera', '2026-09-20T06:30:00-03:00', 21097.5, 1 * 3600 + 48 * 60, 162, 95), race(3, 'Corrida de Natal 5K', '2026-11-29T07:00:00-03:00', 5000, 23 * 60 + 10, 176, 15), race(5, 'Corrida da Ponte 10K', '2026-10-18T07:00:00-03:00', 10000, 48 * 60 + 40, 170, 35), race(4, 'Trilha da Serra 12K', '2026-05-03T07:30:00-03:00', 12000, 78 * 60, 158, 480, true)],
];
const out = sets.map((races) => {
  const z = zones(races.map((r) => ({ ...r, ...r.a, distance: r.distance })));
  if (z.error) throw new Error(z.error);
  const b = (x) => ({ speed: n4(x.speed), lo: n4(x.lo), hi: n4(x.hi) });
  const hr = z.hr && { lt1: n4(z.hr.lt1), lt2: n4(z.hr.lt2), lt1lo: n4(z.hr.lt1lo), lt1hi: n4(z.hr.lt1hi), lt2lo: n4(z.hr.lt2lo), lt2hi: n4(z.hr.lt2hi), n: z.hr.n };
  return JSON.stringify({ method: 1, races, result: { lt1: b(z.lt1), lt2: b(z.lt2), hr: hr || null, best: z.best?.id ?? null } });
});
console.log(JSON.stringify(out));
