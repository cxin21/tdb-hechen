
import fs from "node:fs";
const p="D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl";
const lines=fs.readFileSync(p,"utf8").trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
const inj=lines.filter(l=>l.kind==="injection"&&l.usage);
const vals=inj.map(l=>l.usage.overlapPct??0).sort((a,b)=>a-b);
const q=(arr,f)=>arr[Math.floor((arr.length-1)*f)];
console.log("injection entries",inj.length,"zero",vals.filter(v=>v===0).length,"p50",q(vals,0.5),"p90",q(vals,0.9),"max",vals[vals.length-1]);
function bg(t){const m=new Map();for(let i=0;i<t.length-1;i++){const g=t.slice(i,i+2);m.set(g,(m.get(g)??0)+1);}return m;}
function dice(a,b){const A=bg(a),B=bg(b);let inter=0,ta=0,tb=0;for(const[g,c]of A){ta+=c;inter+=Math.min(c,B.get(g)??0);}for(const c of B.values())tb+=c;return (ta+tb)===0?0:2*inter/(ta+tb);}
const mem=lines.filter(l=>Array.isArray(l.memoryLines)&&l.memoryLines.length&&l.query);
let all=[];let perEntry=[];
for(const e of mem){const ds=e.memoryLines.map(m=>dice(String(e.query),String(m)));perEntry.push(Math.max(...ds));all.push(...ds);}
all.sort((a,b)=>a-b);perEntry.sort((a,b)=>a-b);
console.log("mem entries",mem.length,"linePairs",all.length,"dice p10",q(all,0.1).toFixed(3),"p50",q(all,0.5).toFixed(3),"p90",q(all,0.9).toFixed(3));
console.log("bestLinePerEntry p10",q(perEntry,0.1).toFixed(3),"p50",q(perEntry,0.5).toFixed(3),"p90",q(perEntry,0.9).toFixed(3),"min",perEntry[0].toFixed(3));
