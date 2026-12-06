
import { readFileSync } from "node:fs";
const p = "D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl";
const lines = readFileSync(p,"utf8").split("\n").filter(Boolean);
const inj=[];
for(const l of lines){ let o; try{o=JSON.parse(l);}catch{continue;} if((o.memoryLines||[]).length>0) inj.push(o); }
const picks=inj.slice(-14,-4);
for(const o of picks){
  console.log("###",o.ts||o.at,"| n=",(o.memoryLines||[]).length);
  console.log("Q:",String(o.query||"").replace(/\s+/g," ").slice(0,200));
  for(const m of (o.memoryLines||[]).slice(0,3)) console.log("  L:",String(m).replace(/\s+/g," ").slice(0,150));
  console.log("SCORES:",JSON.stringify((o.selection&&o.selection.scores)||o.scores||null).slice(0,300));
  console.log("RULER:",JSON.stringify(o.ruler||null).slice(0,300));
}
