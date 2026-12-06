
const fs=require('fs');
const pf=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'].filter(f=>fs.existsSync(f));
const p=[];for(const f of pf){for(const l of fs.readFileSync(f,'utf8').split(/\r?\n/)){if(l.trim())try{p.push(JSON.parse(l))}catch{}}}
const since=Date.parse('2026-11-19T04:51:52.867Z');
const w=p.filter(r=>Date.parse(r.ts)>=since);
const realSessions=['session-9b404d96-6838-4a0a-ad61-89008e6f18e5','session-cbe6b829-e7b5-41c9-b4fb-fdffc4121198','session-89dd8661-f79d-4c1d-a3d0-6b512f8c0175'];
for(const sid of realSessions){
  const bound=[...new Set(w.filter(r=>r.event==='card-bound'&&r.sessionId===sid&&r.chars>0).map(r=>r.hash))];
  const sec=[...new Set(w.filter(r=>r.event==='section-read'&&r.sessionId===sid&&/^[0-9a-f]{64}$/.test(r.cardHash||'')).map(r=>r.cardHash))];
  const secChars=w.filter(r=>r.event==='section-read'&&r.sessionId===sid).map(r=>({c:r.chars,s:r.section,ch:(r.cardHash||'').slice(0,8),reason:r.reason}));
  console.log('SID',sid);
  console.log('  boundHashes',JSON.stringify(bound.map(h=>h.slice(0,12))));
  console.log('  sectionCardHashes',JSON.stringify(sec.map(h=>h.slice(0,12))));
  console.log('  intersect',bound.some(h=>sec.includes(h)));
  console.log('  sectionRowsTail',JSON.stringify(secChars.slice(-4)));
}
const jf=['D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl','D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl'];
const j=[];for(const f of jf){for(const l of fs.readFileSync(f,'utf8').split(/\r?\n/)){if(l.trim())try{j.push(JSON.parse(l))}catch{}}}
const jw=j.filter(r=>Date.parse(r.ts)>=since&&r.kind==='injection');
const cardJ=jw.filter(r=>r.card);
console.log('--- journal card rows',cardJ.length);
for(const r of cardJ.slice(-3)) console.log(JSON.stringify(r));
const allJ=j.filter(r=>r.kind==='injection'&&r.card&&r.sessionKey);
console.log('all-time injection rows with card AND sessionKey',allJ.length,'of card rows',j.filter(r=>r.kind==='injection'&&r.card).length);
console.log('phases',JSON.stringify(jw.reduce((m,r)=>{m[r.phase||'none']=(m[r.phase||'none']||0)+1;return m},{})));
