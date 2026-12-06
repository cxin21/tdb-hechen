
import fs from "node:fs";
const files=["D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl","D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl"];
const MARK=["NCC","YJPO","云文库","deck-autopilot","MemoryCore","TDB","td-agemem","燕京","渤化","rerank","召回","人格","soul","插件","采购","询价","委外"];
let inj=0, withMark=0; const dist=[];
for(const f of files){ for(const l of fs.readFileSync(f,"utf8").split("\n")){ if(!l.trim())continue; let j; try{j=JSON.parse(l);}catch{continue;}
  if(!Array.isArray(j.memoryLines)||!j.memoryLines.length||!j.query) continue; inj++;
  const qm=MARK.filter(m=>String(j.query).includes(m));
  if(!qm.length) continue;
  const lines=j.memoryLines.map(String);
  const hit=lines.filter(x=>qm.some(m=>x.includes(m))).length;
  dist.push(hit/lines.length>0?1:0); withMark++;
}}
const rate=dist.length?dist.reduce((a,b)=>a+b,0)/dist.length:0;
console.log("INJECTIONS_WITH_QUERY_MARKER",withMark,"of",inj,"anyOverlapRate",rate.toFixed(3));
// bucketed
const buckets={};
console.log("OK");
