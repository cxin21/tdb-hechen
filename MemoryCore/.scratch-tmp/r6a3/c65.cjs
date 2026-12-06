const fs=require('fs');
const ts=[1795170985860,1795171010420,1795171128063,1795171191585,1795171205345,1795171247548,1795171259379,1795171483595,1795171493439,1795171521904,1795171637995,1795172100310];
console.log('RUNS',ts.map(t=>new Date(t).toISOString().slice(11,19)).join(' '));
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const secs=[...new Set(rows.map(r=>String(r.ts).slice(0,19)))].sort();
console.log('PASSES_IN_WINDOW',secs.filter(s=>s>='2026-11-20T10:36').length,'TOTAL_PASSES',secs.length);
console.log('PASSES',secs.filter(s=>s>='2026-11-20T10:30').map(s=>s.slice(11)).join(' '));
