
import { DatabaseSync } from "node:sqlite";
const mod = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const { classifyContentCardinality, isSupersessionEligible } = mod;
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const rows=db.prepare(`SELECT s.content FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (s.valid_end IS NULL OR s.valid_end='') AND (t.valid_end IS NULL OR t.valid_end='')`).all();
const hist={}; const samples=[];
for(const r of rows){ const v=classifyContentCardinality(String(r.content||"")); const k=v.cardinality+"/"+v.reason+"/"+(isSupersessionEligible(v.cardinality)?"ELIG":"KEEP"); hist[k]=(hist[k]||0)+1; if(samples.length<4&&isSupersessionEligible(v.cardinality)) samples.push(k+" :: "+String(r.content).slice(0,80)); }
console.log("N",rows.length,"HIST",JSON.stringify(hist));
for(const s of samples) console.log("ELIG_SAMPLE",s.replace(/\s+/g," "));
db.close();
