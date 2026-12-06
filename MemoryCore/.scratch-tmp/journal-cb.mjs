import fs from "node:fs";
const rows = fs.readFileSync("D:/TDB/data/logs/persona-injection.jsonl","utf8").trim().split("\n").map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const cb = rows.filter(r=>r.event==="card-bound").slice(-3);
const bp = rows.filter(r=>r.event==="bind-probe").slice(-2);
console.log(JSON.stringify({cardBound:cb, bindProbe:bp},null,1).slice(0,2200));
