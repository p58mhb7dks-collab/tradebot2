// Walk-forward-Backtest v2: testet 15-Minuten- und 1-Stunden-Kerzen über ca. 2 Jahre.
// Wählt auf Trainingsdaten die beste Variante und bewertet sie NUR auf unbekannten Testdaten.
import fs from 'fs';
import { klines, prep, STRATS, sim, stats, f } from './core.mjs';
const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')), SC = +process.env.SCALE || 1, K = 6;
const TFS = [
  { tf: '15m', htf: '1h', bars: 96, n: 70000 }, // Trend aus 1h, Trade max. 24 h offen
  { tf: '1h', htf: '4h', bars: 48, n: 17520 }    // Trend aus 4h, Trade max. 48 h offen
];
const SYMS = [...cfg.symbols, 'BNBUSDT', 'XRPUSDT', 'ADAUSDT'];
const grid = {
  pullback: { touch: [2, 3], rl: [45], rh: [70], rr: [1.5, 2, 3], buf: [.2, .5], dmin: [.5, 1], dmax: [3] },
  elliott: { fl: [.382, .5], fh: [.786], buf: [.2, .5], dmin: [.5], dmax: [3, 5], minrr: [1.2, 1.8] }
};
const cands = [];
for (const [st, g] of Object.entries(grid)) {
  let a = [{}]; for (const [k, vals] of Object.entries(g)) a = a.flatMap(o => vals.map(v => ({ ...o, [k]: v })));
  a.forEach(p => cands.push({ st, p, key: st + ' ' + JSON.stringify(p) }));
}
async function run(T) {
  const n = Math.round(T.n * SC), tr = new Map(cands.map(c => [c.key, []]));
  for (const sym of SYMS) {
    const c = (await klines(sym, T.tf, n)).slice(0, -1), h = await klines(sym, T.htf, Math.ceil(n / 4) + 300), P = prep(c, h);
    for (const cd of cands) {
      let cool = 0;
      for (let i = 60; i < c.length - 1; i++) {
        if (i < cool) continue;
        const s = STRATS[cd.st](c, P, i, cd.p); if (!s) continue;
        const o = sim(c, i, s, T.bars); if (!o) continue;
        tr.get(cd.key).push({ t: s.t, r: o.r }); cool = o.j + 1;
      }
    }
    console.log(T.tf, sym, 'fertig', c.length, 'Kerzen');
  }
  const all = [...tr.values()].flat().map(x => x.t); if (!all.length) return { tf: T.tf, verdict: 'Keine Trades gefunden' };
  const t0 = all.reduce((a, b) => Math.min(a, b), Infinity), t1 = all.reduce((a, b) => Math.max(a, b), -Infinity), step = (t1 - t0) / K;
  const rs = (key, a, b) => tr.get(key).filter(x => x.t >= a && x.t < b).map(x => x.r), oos = [], rows = [];
  for (let k = 3; k < K; k++) {
    const a = t0 + k * step, b = a + step + 1; let best = null;
    for (const cd of cands) { const s = stats(rs(cd.key, t0, a)); if (s.n >= 15 && (!best || s.avg > best.s.avg)) best = { cd, s } }
    if (!best) continue;
    const o = rs(best.cd.key, a, b); oos.push(...o);
    rows.push({ fold: k, pick: best.cd.key, train: stats(rs(best.cd.key, t0, a)), test: stats(o) });
  }
  const tot = stats(oos);
  const verdict = tot.n < 100 ? 'ZU WENIGE TRADES für ein Urteil' : (tot.avg > 0.1 && tot.pf > 1.2 ? 'Vorteil möglich, weiter auf Demo vorwärts testen' : 'KEIN belegter Vorteil. Nicht mit echtem Geld handeln');
  console.log(`\n== ${T.tf} (nur ungesehene Daten): n=${tot.n}, Ø ${f(tot.avg)} R, PF ${f(tot.pf)} -> ${verdict}`);
  for (const r of rows) console.log(`  Fold ${r.fold}: ${r.pick}\n    Train n=${r.train.n} Ø ${f(r.train.avg)} R | Test n=${r.test.n} Ø ${f(r.test.avg)} R PF ${f(r.test.pf)}`);
  return { tf: T.tf, oos: tot, verdict, folds: rows };
}
const res = [];
for (const T of TFS) res.push(await run(T));
fs.writeFileSync('results.json', JSON.stringify({ datum: new Date().toISOString(), gebuehr: '0,08 % pro Trade', tests: res }, null, 1));
