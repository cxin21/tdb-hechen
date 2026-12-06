
import fs from "node:fs";
const files=["D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl","D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl"];
const simHist={}; let dupSum=0, linesWithSel=0, linesWithDupKey=0, injWithRuler=0, n=0;
for(const f of files){ for(const l of fs.readFileSync(f,"utf8").split("\n")){ if(!l.trim())continue; let j; try{j=JSON.parse(l);}catch{continue;} n++;
  const d=j?.ruler?.dedupeSim; if(d!==undefined){ simHist[String(d)]=(simHist[String(d)]||0)+1; injWithRuler++; }
  const dd=j?.selection?.droppedBy; if(dd){ linesWithSel++; if(dd.dup!==undefined){ linesWithDupKey++; dupSum+=Number(dd.dup||0);} }
}}
console.log("N",n,"injWithRuler",injWithRuler,"dedupeSimHist",JSON.stringify(simHist));
console.log("linesWithSelection",linesWithSel,"linesWithDupDrops",linesWithDupKey,"dupDroppedTotal",dupSum);
