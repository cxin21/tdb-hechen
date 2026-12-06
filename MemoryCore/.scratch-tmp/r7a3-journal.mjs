
import fs from "node:fs";
const p="D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl";
const st=fs.statSync(p);
const lines=fs.readFileSync(p,"utf8").trim().split(/\r?\n/).filter(Boolean);
console.log("bytes",st.size,"lines",lines.length);
const first=JSON.parse(lines[0]); console.log("keys",Object.keys(first).join(","));
console.log("sample",JSON.stringify(first).slice(0,900));
const last=JSON.parse(lines[lines.length-1]);
console.log("lastKeys",Object.keys(last).join(","));
console.log("lastSample",JSON.stringify(last).slice(0,900));
