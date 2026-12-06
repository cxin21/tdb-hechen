import fs from "node:fs";
const rows = fs.readFileSync("D:/TDB/data/logs/persona-injection.jsonl","utf8").trim().split("\n").map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const names = new Map();
for(const r of rows){const n=r.event??r.kind??"(none)";names.set(n,(names.get(n)??0)+1)}
const last = rows.slice(-3);
console.log(JSON.stringify({file:"persona-injection.jsonl", rows:rows.length, names:Object.fromEntries(names), sample:last},null,1).slice(0,2500));
const files = fs.readdirSync("D:/TDB/data/logs").filter(f=>f.includes("inject")||f.includes("persona")||f.includes("recall"));
console.log(JSON.stringify({logFiles:files}));
