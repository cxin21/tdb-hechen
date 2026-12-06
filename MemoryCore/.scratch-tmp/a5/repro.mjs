
import fs from 'node:fs';
const dir = 'D:/TDB/data/logs/recall/';
const files = fs.readdirSync(dir).filter(f => f.startsWith('recall-journal-team-2k12lgb650-agt-2m7buribzz')).sort();
const NOW = Date.parse('2026-11-20T04:52:24.403Z');
const FROM = NOW - 24 * 3600 * 1000;
const rows = [];
for (const f of files) {
  const lines = fs.readFileSync(dir + f, 'utf8').split('\n').filter(Boolean);
  for (const l of lines) { try { rows.push(JSON.parse(l)); } catch {} }
}
const inWin = rows.filter(r => Date.parse(r.ts) >= FROM && Date.parse(r.ts) <= NOW);
console.log('total rows', rows.length, 'in 24h window', inWin.length);
const inj = inWin.filter(r => r.kind === 'injection');
const recall = inWin.filter(r => r.soul !== undefined);
console.log('injections', inj.length, 'recallRows', recall.length);
const cardRows = inj.filter(r => r.card !== undefined && r.card.hash !== '');
console.log('cardRows(sectionReadCount)', cardRows.length, 'of which with sessionKey', cardRows.filter(r => r.sessionKey !== undefined).length);
const lastCard = cardRows.slice().sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0];
console.log('lastCard', JSON.stringify(lastCard && { ts: lastCard.ts, version: lastCard.card.version, hash: String(lastCard.card.hash).slice(0, 12), chars: lastCard.card.chars }));
const volRows = inj.filter(r => r.volatile !== undefined);
const lastVol = volRows.slice().sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0];
console.log('lastVolatile', JSON.stringify(lastVol && { ts: lastVol.ts, sessionKey: lastVol.sessionKey, volatile: lastVol.volatile }));
// pairs
const injByS = new Map(), recByS = new Map();
for (const r of inj) if (r.sessionKey !== undefined) { const l = injByS.get(r.sessionKey) ?? []; l.push(r); injByS.set(r.sessionKey, l); }
for (const r of recall) if (r.sessionKey !== undefined) { const l = recByS.get(r.sessionKey) ?? []; l.push(r); recByS.set(r.sessionKey, l); }
let matched = 0, mismatch = 0, byHash = 0, byTurn = 0;
const detail = [];
for (const [s, recs] of recByS) {
  const irs = injByS.get(s); if (!irs || !irs.length) continue;
  matched++;
  const turnChars = recs.map(r => r.soul?.turnChars).filter(c => typeof c === 'number');
  const vols = irs.filter(r => r.volatile !== undefined).map(r => r.volatile);
  let mm = false;
  if (turnChars.length && vols.length) { const v = vols[vols.length - 1].chars; if (turnChars.some(c => c !== v)) mm = true; }
  if (mm) mismatch++;
  const injHashes = irs.filter(r => r.card !== undefined && r.card.hash !== '').map(r => r.card.hash);
  const recHashes = recs.map(r => r.soul?.sessionInit?.hash).filter(h => typeof h === 'string' && h !== '');
  if (injHashes.some(h => recHashes.includes(h))) byHash++;
  detail.push({ session: s.slice(0, 44), injRows: irs.length, recallRows: recs.length, turnChars, volChars: vols.map(v => v.chars), lastVol: vols.length ? vols[vols.length - 1].chars : null, mismatch: mm, sessionInitChars: recs.map(r => r.soul?.sessionInit?.chars), sessionInitHash: recs.map(r => r.soul?.sessionInit?.hash && String(r.soul.sessionInit.hash).slice(0, 10)), injCardHashes: injHashes.map(h => String(h).slice(0, 10)) });
}
console.log('pairs matched', matched, 'charMismatch', mismatch, 'byHash', byHash);
for (const d of detail) console.log(JSON.stringify(d));
