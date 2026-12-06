
import fs from 'node:fs';
const p='D:/TDB/data/logs/persona-injection.jsonl';
const st=fs.statSync(p);
const buf=fs.readFileSync(p,'utf8').split('\n').filter(Boolean);
let bad=0; const rows=[];
for(const l of buf){ try{ rows.push(JSON.parse(l)); }catch{ bad++; } }
const now=Date.now(); const since=now-6*3600*1000;
const win=rows.filter(o=>Date.parse(o.ts)>=since);
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const ident=o=>{ const t=(o.teamId||o.identity||''); return null; };
const evCount={};
for(const o of win) evCount[o.event]=(evCount[o.event]||0)+1;
const counted=new Set(['section-read','card-bound','card-bound-failed','card-empty']);
const countedWin=win.filter(o=>counted.has(o.event));
// identity fields live where? inspect a card-bound row and a section-read row
const cb=win.filter(o=>o.event==='card-bound');
const sr=win.filter(o=>o.event==='section-read'&&o.cardHash);
const sample = { cardBound: cb.slice(-1)[0], sectionRead: sr.slice(-1)[0] };
// tenant match attempt via fields
const tenantOf=o=>{ const id=o.identity||o.sessionIdentity||{}; return [id.team||id.teamId||o.teamId||'', id.user||id.userId||o.userId||'', id.agent||id.agentId||o.agentId||'']; };
const prodCounted=countedWin.filter(o=>{const [t,u,a]=tenantOf(o); return t===T&&u===U&&a===A;});
const noIdentCounted=countedWin.filter(o=>{const [t]=tenantOf(o); return !t;});
const out={ fileBytes: st.size, lines: buf.length, badLines: bad, firstTs: rows[0]?.ts, lastTs: rows.slice(-1)[0]?.ts,
  winRows: win.length, evCount, countedWin: countedWin.length, prodCounted: prodCounted.length, noIdentCounted: noIdentCounted.length,
  prodByEvent: prodCounted.reduce((m,o)=>(m[o.event]=(m[o.event]||0)+1,m),{}),
  sampleKeys: { cardBound: Object.keys(sample.cardBound||{}), sectionRead: Object.keys(sample.sectionRead||{}) },
  sampleCardBound: sample.cardBound, sampleSectionRead: sample.sectionRead };
console.log(JSON.stringify(out).slice(0,6000));
