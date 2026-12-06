import fs from 'node:fs';
const lines = fs.readFileSync('D:/TDB/data/logs/persona-injection.jsonl','utf8').split(String.fromCharCode(10)).filter(Boolean);
const L = lines.map(l => JSON.parse(l));
const hour = new Map();
for (const d of L) {
  if (d.event !== 'section-read') continue;
  const h = (d.ts||'').slice(0,13);
  const e = hour.get(h) || {ok:0,nc:0,empty:0,other:0};
  if (d.reason === 'no-card') e.nc++;
  else if (d.reason === 'empty-segment') e.empty++;
  else if ((d.chars||0) > 0) e.ok++;
  else e.other++;
  hour.set(h,e);
}
for (const k of [...hour.keys()].sort()) console.log(k, JSON.stringify(hour.get(k)));
const evBy = new Map();
for (const d of L) { const s = evBy.get(d.sessionId)||new Set(); s.add(d.event); evBy.set(d.sessionId,s); }
const only = [...evBy].filter(([s,set]) => set.size===1 && set.has('section-read')).map(([s]) => s);
console.log('sessions only section-read:', only.length, only.slice(0,5).join(','));
