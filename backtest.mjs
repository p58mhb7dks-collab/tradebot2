// Walk-forward-Backtest: wählt auf Trainingsdaten die beste Variante und bewertet sie NUR auf unbekannten Testdaten.
import fs from 'fs';
import { klines, prep, STRATS, sim, stats, f } from './core.mjs';
const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')), N5 = +process.env.CANDLES || 26000, K = 6;
const grid = { pullback: { touch: [2, 3], rl: [45], rh: [70], rr: [1.5, 2, 3], buf: [.2, .5], dmin: [.5], dmax: [3] }, elliott: { fl: [.382, .5], fh: [.786], buf: [.2, .5], dmin: [.5], dmax: [3, 5], minrr: [1.2, 1.8] } };
const cands = []; for (const [st, g] of Object.entries(grid)) { let a = [{}]; for (const [k, vals] of Object.entries(g)) a = a.flatMap(o => vals.map(v => ({ ...o, [k]: v }))); a.forEach(p => cands.push({ st, p, key: st + ' ' + JSON.stringify(p) })) }
const tr = new Map(cands.map(c => [c.key, []]));
for (const sym of cfg.symbols) {
  const c5 = (await klines(sym, '5m', N5)).slice(0, -1), c1 = await klines(sym, '1h', Math.ceil(N5 / 12) + 300), P = prep(c5, c1);
  for (const cd of cands) { let cool = 0; for (let i = 60; i < c5.length - 1; i++) { if (i < cool) continue; const s = STRATS[cd.st](c5, P, i, cd.p); if (!s) continue; const o = sim(c5, i, s); if (!o) continue; tr.get(cd.key).push({ t: s.t, r: o.r }); cool = o.j + 1 } }
  console.log(sym, 'fertig', c5.length, 'Kerzen');
}
const all = [...tr.values()].flat().map(x => x.t), t0 = Math.min(...all), t1 = Math.max(...all), step = (t1 - t0) / K;
const rs = (key, a, b) => tr.get(key).filter(x => x.t >= a && x.t < b).map(x => x.r), oos = [], rows = [];
for (let k = 3; k < K; k++) {
  const a = t0 + k * step, b = a + step + 1; let best = null;
  for (const cd of cands) { const s = stats(rs(cd.key, t0, a)); if (s.n >= 20 && (!best || s.avg > best.s.avg)) best = { cd, s } }
  if (!best) continue; const o = rs(best.cd.key, a, b); oos.push(...o);
  rows.push({ fold: k, pick: best.cd.key, train: stats(rs(best.cd.key, t0, a)), test: stats(o) });
}
const tot = stats(oos);
const verdict = tot.n >= 100 && tot.avg > 0.1 && tot.pf > 1.2 ? 'Vorteil möglich, weiter auf Demo vorwärts testen' : 'KEIN belegter Vorteil. Nicht mit echtem Geld handeln';
const out = { datum: new Date().toISOString(), kerzen: N5, gebuehr: '0,08 % pro Trade', oos: tot, verdict, folds: rows };
fs.writeFileSync('results.json', JSON.stringify(out, null, 1));
for (const r of rows) console.log(`Fold ${r.fold}: ${r.pick}\n  Train n=${r.train.n} Ø ${f(r.train.avg)} R | Test n=${r.test.n} Ø ${f(r.test.avg)} R PF ${f(r.test.pf)}`);
console.log(`GESAMT (nur ungesehene Daten): n=${tot.n}, Ø ${f(tot.avg)} R, PF ${f(tot.pf)}\n${verdict}`);
