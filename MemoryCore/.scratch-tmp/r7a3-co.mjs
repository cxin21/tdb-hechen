
import fs from "node:fs";
const files=["D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl","D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl"];
const DUP=["m_1794270526207_f3b26ae7","m_1794271634617_29f21ac1","m_1794279683980_33d5cc4a","m_1794280712898_3b5355dd"];
let coOccur=0; const samples=[];
for(const f of files){ for(const l of fs.readFileSync(f,"utf8").split("\n")){ if(!l.trim())continue; let j; try{j=JSON.parse(l);}catch{continue;}
  const txt=JSON.stringify(j.memoryLines||[]);
  const hit=DUP.filter(d=>txt.includes(d)||txt.includes(d.replace("m_","")));
  if(hit.length>=2) coOccur++;
  if(samples.length<40 && Array.isArray(j.memoryLines) && j.memoryLines.length>=2 && j.query && j.query.length>25) samples.push({ts:j.ts,q:String(j.query).replace(/\s+/g," ").slice(0,150),m:j.memoryLines.slice(0,4).map(x=>String(x).replace(/\s+/g," ").slice(0,150))});
}}
console.log("COOCCUR_DUP_PAIRS_IN_ONE_INJECTION",coOccur);
for(const s of samples.slice(0,3)) console.log("=== ",s.ts,"\nQ:",s.q,"\n"+s.m.map(x=>"  - "+x).join("\n"));
