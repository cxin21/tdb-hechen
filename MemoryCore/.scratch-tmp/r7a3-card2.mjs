
import { DatabaseSync } from "node:sqlite";
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const GENERIC=["is","are","was","were","be","been","has","have","had","use","used","uses","end","ends","find","found","changed","recall","ready","received","started","owned","member","members","try","tried","make","made","made"];
// 1) whole-table multi rate on a systematic sample (every 20th row)
const rows=db.prepare("SELECT record_id,content FROM l1_records WHERE (rowid % 20)=0").all();
const hist={};let n=0;
for(const r of rows){n++;const v=classifyContentCardinality(String(r.content||""));hist[v.cardinality]=(hist[v.cardinality]||0)+1;}
console.log("SAMPLE",n,JSON.stringify(hist));
// 2) on the 888 double-live duplicate pairs: which cue, and how many are duplicates by content equality-ish
const pairs=db.prepare(`SELECT l.source_id,l.target_id,s.content sc,t.content tc FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (s.valid_end IS NULL OR s.valid_end='') AND (t.valid_end IS NULL OR t.valid_end='')`).all();
let genericOnly=0; const ex=[];
for(const p of pairs){ const v=classifyContentCardinality(String(p.sc||"")); const reason=v.reason.replace("content-multi-cue:",""); if(GENERIC.includes(reason)){genericOnly++; if(ex.length<2) ex.push({cue:reason,t:String(p.sc).slice(0,120).replace(/\s+/g," "),u:String(p.tc).slice(0,120).replace(/\s+/g," ")});} }
console.log("PAIRS",pairs.length,"GENERIC_CUE_ONLY",genericOnly);
for(const e of ex) console.log("EX cue="+e.cue+"\n  S: "+e.t+"\n  T: "+e.u);
db.close();
