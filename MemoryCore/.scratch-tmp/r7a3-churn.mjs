
import fs from "node:fs";
const p="D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl";
const lines=fs.readFileSync(p,"utf8").trim().split("\n");
const byBlock=new Map(); const all=new Map();
let rows=0,withClaims=0,withEvents=0;
for(const l of lines){ let r; try{r=JSON.parse(l);}catch{continue;} rows++;
  if((r.droppedClaims||0)>0)withClaims++;
  if((r.droppedEvents||0)>0)withEvents++;
  const key=r.block; if(!byBlock.has(key))byBlock.set(key,{rows:0,dC:0,dE:0,texts:[]});
  const b=byBlock.get(key); b.rows++; b.dC+=r.droppedClaims||0; b.dE+=r.droppedEvents||0;
  for(const t of r.droppedClaimTexts||[]){ b.texts.push(t); all.set(t,(all.get(t)||0)+1); }
}
console.log("LEDGER_ROWS",rows,"WITH_CLAIM_DROPS",withClaims,"WITH_EVENT_DROPS",withEvents);
const repeats=[...all.entries()].filter(([t,c])=>c>1).length;
console.log("DISTINCT_CLAIM_TEXTS",all.size,"TEXTS_DROPPED_MORE_THAN_ONCE",repeats);
const top=[...all.entries()].sort((a,b)=>b[1]-a[1]).slice(0,4);
for(const [t,c] of top) console.log("REPEAT",c,String(t).slice(0,80).replace(/\s+/g," "));
for(const [k,v] of [...byBlock.entries()].sort((a,b)=>b[1].dC-a[1].dC).slice(0,4)) console.log("BLOCK",JSON.stringify({b:k.slice(0,28),rows:v.rows,dC:v.dC,dE:v.dE,distinct:new Set(v.texts).size}));
