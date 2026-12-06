
import fs from "node:fs";
const p="D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl";
const lines=fs.readFileSync(p,"utf8").split("\n").filter(Boolean);
let dupTotal=0, inj=0, mem=0; const reasons={};
const sampleQueries=[];
for(const l of lines){ let j; try{j=JSON.parse(l);}catch{continue;}
  const s=JSON.stringify(j);
  if(s.includes('"dup"')) dupTotal++;
  if(j.kind==="injection") inj++;
  if(Array.isArray(j.memoryLines)) { mem++;
     if(j.droppedBy){ for(const [k,v] of Object.entries(j.droppedBy)) reasons[k]=(reasons[k]||0)+Number(v||0); }
     if(sampleQueries.length<3 && Array.isArray(j.memoryLines) && j.memoryLines.length>=3) sampleQueries.push({q:String(j.query||"").slice(0,80), n:j.memoryLines.length, m:j.memoryLines.slice(0,3).map(x=>String(x).slice(0,95))});
  }
}
console.log("TOTAL",lines.length,"inj",inj,"withMem",mem,"linesContainingDup",dupTotal);
console.log("DROPREASONS",JSON.stringify(reasons));
for(const s of sampleQueries) console.log("SAMPLE",JSON.stringify(s,null,0).slice(0,700));
