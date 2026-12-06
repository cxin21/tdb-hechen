
import fs from "node:fs";
const L = fs.readFileSync("D:/TDB/data/logs/persona-injection.jsonl","utf8").trim().split("\n").map(JSON.parse);
const sr = L.filter(x=>x.event==="section-read");
const noc = new Set(sr.filter(x=>x.reason==="no-card").map(x=>x.sessionId));
const inh = L.filter(x=>x.event==="card-inherited"||x.event==="card-bound");
console.log("inherited/bound events sessions:", new Set(inh.map(x=>x.sessionId)).size, JSON.stringify(inh.slice(0,3).map(x=>({e:x.event,s:x.sessionId&&x.sessionId.slice(0,14),b:x.bytes,src:x.source}))));
const inhSet = new Set(inh.map(x=>x.sessionId));
console.log("no-card sessions that ALSO inherited:", [...noc].filter(s=>inhSet.has(s)).length, "of", noc.size);
// time span per no-card session
const first = {}, last = {};
for (const x of sr) { if(!first[x.sessionId]) first[x.sessionId]=x.ts; last[x.sessionId]=x.ts; }
const spans = [...noc].slice(0,10).map(s=>s.slice(0,14)+" "+(last[s]>first[s]?Math.round((new Date(last[s])-new Date(first[s]))/1000)+"s":"1shot"));
console.log("no-card spans sample:", JSON.stringify(spans));
const oneShot = [...noc].filter(s=>first[s]===last[s]).length;
console.log("no-card sessions with a single section-read timestamp (one-shot):", oneShot, "/", noc.size);
