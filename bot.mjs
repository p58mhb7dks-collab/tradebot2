// Live-Bot (nur Demo/Papier). Läuft alle 5 Min per GitHub Actions. Strategie-Wechsel nur nach deiner Freigabe.
import fs from 'fs';
import { klines, prep, STRATS, sim, stats, f, day } from './core.mjs';
const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')), R = cfg.risk / 100, L = cfg.limits;
let S; try { S = JSON.parse(fs.readFileSync('state.json', 'utf8')) } catch (e) { S = { T: [], last: {}, tid: 1, proposal: null } }
const before = JSON.stringify(S), msgs = [];
S.champ = S.champ ?? cfg.champion;
const vn = id => (cfg.variants.find(v => v.id == id) || { name: '?' }).name;
const vs = id => stats(S.T.filter(x => x.v == id && x.r != null).map(x => x.r));

function guard() { // Challenge-Schutz: gibt Grund zurück, wenn offiziell nicht gehandelt werden darf
  const off = S.T.filter(x => x.off), cl = off.filter(x => x.r != null).sort((a, b) => a.xt - b.xt);
  let eq = 0, pk = 0, dd = 0; for (const x of cl) { eq += x.r * R; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq) }
  const td = day(Date.now(), cfg.tz), today = cl.filter(x => day(x.xt, cfg.tz) == td).reduce((a, x) => a + x.r * R, 0);
  let streak = 0; for (let i = cl.length - 1; i >= 0 && cl[i].r <= 0; i--) streak++;
  if (dd >= L.maxDD / 100) return 'Drawdown-Limit erreicht (Bot bleibt aus, bis du es freigibst)';
  if (today <= -L.dailyLoss / 100) return 'Tagesverlust-Limit';
  if (streak >= L.pauseAfter && Date.now() - cl[cl.length - 1].xt < L.pauseHours * 36e5) return 'Pause nach Verlustserie';
  if (off.filter(x => x.r == null).length >= L.maxOpen) return 'Max. offene Trades';
  return null;
}
if (cfg.approve && S.proposal && cfg.approve === S.proposal.id) { S.champ = S.proposal.variant; msgs.push(`Freigegeben: ${vn(S.champ)} ist jetzt Champion.`); S.proposal = null }

for (const sym of cfg.symbols) {
  let c5, c1; try { [c5, c1] = await Promise.all([klines(sym, '5m', 400), klines(sym, '1h', 500)]) } catch (e) { console.log(e.message); continue }
  const c = c5[c5.length - 1].ct > Date.now() ? c5.slice(0, -1) : c5, P = prep(c, c1);
  for (const x of S.T.filter(x => x.sym == sym && x.r == null)) {
    const i = c.findIndex(k => k.t == x.t);
    if (i < 0) { x.r = 0; x.xt = Date.now(); continue }
    const o = sim(c, i, x); if (o) { x.r = o.r; x.xt = c[o.j].t }
  }
  const lastT = S.last[sym], st0 = lastT ? c.findIndex(k => k.t > lastT) : c.length - 1;
  if (st0 >= 0) for (const v of cfg.variants) {
    let bu = -1; for (const x of S.T.filter(x => x.sym == sym && x.v == v.id)) bu = Math.max(bu, x.r == null ? Infinity : x.xt);
    for (let i = Math.max(st0, 60); i < c.length; i++) {
      if (c[i].t <= bu) continue;
      const s = STRATS[v.strat](c, P, i, v.p); if (!s) continue;
      const g = v.id == S.champ ? guard() : 'shadow', off = g === null, o = sim(c, i, s);
      const x = { id: S.tid++, v: v.id, sym, ...s, r: o ? o.r : null, xt: o ? c[o.j].t : null, off };
      S.T.push(x); bu = o ? x.xt : Infinity;
      if (off && i >= c.length - 3) msgs.push(`${x.dir == 1 ? 'LONG' : 'SHORT'} ${sym} (${vn(v.id)})\nEinstieg ${f(x.e, x.e < 10 ? 4 : 2)}, Stop ${f(x.sl, x.e < 10 ? 4 : 2)}, Ziel ${f(x.tp, x.e < 10 ? 4 : 2)}\nRisiko ${cfg.risk} % = ${f(cfg.acct * R, 0)} $`);
      else if (v.id == S.champ && g && g !== 'shadow' && S.gmsg !== g) { msgs.push('Schutz aktiv: ' + g); S.gmsg = g }
    }
  }
  S.last[sym] = c[c.length - 1].t;
}
// Vorschlag statt automatischem Wechsel
const cs = vs(S.champ);
for (const v of cfg.variants) {
  if (v.id == S.champ) continue; const s = vs(v.id);
  if (s.n >= cfg.evo.minTrades && s.avg > 0 && s.avg > cs.avg + cfg.evo.minEdge && (!S.proposal || S.proposal.variant != v.id)) {
    S.proposal = { id: 'P' + Date.now().toString(36), variant: v.id };
    msgs.push(`Vorschlag: ${v.name} statt ${vn(S.champ)}. Ø ${f(s.avg)} R über ${s.n} Trades (Champion ${f(cs.avg)} R). Zum Freigeben in config.json "approve": "${S.proposal.id}" setzen.`);
  }
}
const hr = +new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: cfg.tz }), td = day(Date.now(), cfg.tz);
if (hr >= 21 && S.rep != td) {
  S.rep = td; const t = S.T.filter(x => x.off && x.r != null && day(x.xt, cfg.tz) == td), s = stats(t.map(x => x.r));
  msgs.push(`Tagesbilanz ${td}: ${s.n} Trades, ${f(s.sum)} R = ${f(s.sum * cfg.risk, 1)} % Konto.`);
}
if (S.T.length > 3000) S.T = S.T.slice(-2500);
const t = process.env.NTFY_TOPIC;
if (t && msgs.length) try { await fetch('https://ntfy.sh/' + t, { method: 'POST', headers: { Title: 'Trading-Bot' }, body: msgs.join('\n\n') }) } catch (e) {}
if (JSON.stringify(S) !== before) fs.writeFileSync('state.json', JSON.stringify(S));
console.log('fertig', new Date().toISOString(), msgs.length);
