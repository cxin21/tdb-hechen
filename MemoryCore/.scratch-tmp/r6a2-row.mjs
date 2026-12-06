import fs from "node:fs";
const L = fs.readFileSync("D:/TDB/data/logs/persona-injection.jsonl","utf8").split("\n").filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const r = L.filter(x=>x.event==="turn-append" && x.ts.startsWith("2026-11-20T04:50")).pop();
console.log(JSON.stringify(r, null, 1).slice(0, 1500));
