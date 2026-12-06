import fs from "node:fs";
const raw = fs.readFileSync("D:/TDB/data/logs/persona-injection.jsonl","utf8").trim().split("\n");
const rows = raw.map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const cutoff = Date.now()-24*3600*1000;
const recent = rows.filter(r=>{const t=Date.parse(r.ts??r.at??0);return Number.isFinite(t)&&t>=cutoff});
const bySess = new Map();
for(const r of recent){
  const k = r.sessionKey ?? r.sessionId ?? "(none)";
  const e = bySess.get(k) ?? {inj:[],sec:[]};
  if(r.event==="injection"||r.card) e.inj.push(r);
  if(r.event==="section-read") e.sec.push(r);
  bySess.set(k,e);
}
const out=[];
for(const [k,v] of bySess){
  if(!v.inj.length && !v.sec.length) continue;
  const injHashes = [...new Set(v.inj.map(r=>r.card?.hash).filter(Boolean))];
  const secCardHashes=[...new Set(v.sec.map(r=>r.cardHash).filter(Boolean))];
  out.push({k: String(k).slice(0,18), inj:v.inj.length, sec:v.sec.length, injHashes:injHashes.map(h=>String(h).slice(0,10)),
    secCardHashes:secCardHashes.map(h=>String(h).slice(0,10)), intersect: injHashes.filter(h=>secCardHashes.includes(h)).length,
    secReasons:[...new Set(v.sec.map(r=>r.reason||"-"))]});
}
out.sort((a,b)=>b.inj-a.inj);
console.log(JSON.stringify({total:recent.length, sessions:out.length, top:out.slice(0,8)},null,1).slice(0,3000));
