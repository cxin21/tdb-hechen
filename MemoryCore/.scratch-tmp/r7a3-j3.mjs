
import { readFileSync } from "node:fs";
const p = "D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl";
const lines = readFileSync(p,"utf8").split("\n").filter(Boolean);
const inj=[];
for(const l of lines){ let o; try{o=JSON.parse(l);}catch{continue;} if(o.kind==="injection"||o.memoryLines) inj.push(o); }
const picks=[];
for(let i=inj.length-1;i>=0 && picks.length<3;i--){ const o=inj[i]; if((o.memoryLines||[]).length>0) picks.push(o); }
for(const o of picks.reverse()){
  console.log("=== TS",o.ts||o.at,"| Q:",String(o.query||"").slice(0,300));
  console.log("LINES:");
  for(const m of (o.memoryLines||[]).slice(0,6)) console.log("  -",String(m).slice(0,220));
}
