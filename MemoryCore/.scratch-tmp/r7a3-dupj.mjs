
import fs from "node:fs";
const p="D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl";
const lines=fs.readFileSync(p,"utf8").split("\n").filter(Boolean);
let shown=0; const keys=new Set();
for(const l of lines){ if(!l.includes('"dup"')) continue; let j; try{j=JSON.parse(l);}catch{continue;}
  const walk=(o,pre)=>{ if(o&&typeof o==="object"){ for(const k of Object.keys(o)){ if(k==="dup"||k==="dedupeSim") keys.add(pre+k); walk(o[k],pre+k+"."); } } };
  walk(j,"");
  if(shown<2){ console.log("LINE",l.slice(0,1200)); shown++; }
}
console.log("KEYS",JSON.stringify([...keys]));
