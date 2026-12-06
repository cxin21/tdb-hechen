
import fs from 'node:fs';
const f = 'D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl';
const NOW = Date.parse('2026-11-20T04:52:24.403Z'), FROM = NOW - 24 * 3600 * 1000;
const all = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const rows = all.filter(r => Date.parse(r.ts) >= FROM && Date.parse(r.ts) <= NOW);
const inj = rows.filter(r => r.kind === 'injection');
const recall = rows.filter(r => r.soul !== undefined);
console.log(JSON.stringify({ fileRows: all.length, windowRows: rows.length, injections: inj.length, recallRows: recall.length }));
const cardRows = inj.filter(r => r.card !== undefined && r.card.hash !== '');
console.log('sectionReadCount', cardRows.length, 'withSessionKey', cardRows.filter(r => r.sessionKey !== undefined).length);
const byS = new Map(), rec = new Map();
for (const r of inj) if (r.sessionKey !== undefined) { const l = byS.get(r.sessionKey) ?? []; l.push(r); byS.set(r.sessionKey, l); }
for (const r of recall) if (r.sessionKey !== undefined) { const l = rec.get(r.sessionKey) ?? []; l.push(r); rec.set(r.sessionKey, l); }
let matched = 0, mm = 0, byHash = 0;
const det = [];
for (const [s, rs] of rec) {
  const irs = byS.get(s); if (!irs || !irs.length) continue;
  matched++;
  const turnChars = rs.map(r => r.soul?.turnChars).filter(c => typeof c === 'number');
  const vols = irs.filter(r => r.volatile !== undefined).map(r => r.volatile);
  let bad = false;
  if (turnChars.length && vols.length) { const v = vols[vols.length - 1].chars; if (turnChars.some(c => c !== v)) bad = true; }
  if (bad) mm++;
  const ih = irs.filter(r => r.card !== undefined && r.card.hash !== '').map(r => r.card.hash);
  const rh = rs.map(r => r.soul?.sessionInit?.hash).filter(h => typeof h === 'string' && h !== '');
  if (ih.some(h => rh.includes(h))) byHash++;
  det.push({ session: s.slice(0, 30), injRows: irs.length, turnChars: [...new Set(turnChars)], volChars: vols.map(v => v.chars), mismatch: bad, initChars: [...new Set(rs.map(r => r.soul?.sessionInit?.chars))], initHash: [...new Set(rs.map(r => r.soul?.sessionInit?.hash).filter(Boolean).map(h => String(h).slice(0, 10)))] });
}
console.log('matched', matched, 'charMismatch', mm, 'sessionsByHash', byHash);
for (const d of det) console.log(JSON.stringify(d));
const lastCard = cardRows.slice().sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0];
const lastVol = inj.filter(r => r.volatile !== undefined).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0];
console.log('lastCard', lastCard && JSON.stringify({ ts: lastCard.ts, v: lastCard.card.version, chars: lastCard.card.chars, hash: String(lastCard.card.hash).slice(0, 12) }));
console.log('lastVolatile', lastVol && JSON.stringify({ ts: lastVol.ts, v: lastVol.volatile }));
