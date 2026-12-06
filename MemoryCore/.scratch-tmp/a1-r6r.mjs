
import fs from "node:fs";
const L = fs.readFileSync("D:/TDB/data/logs/persona-injection.jsonl","utf8").trim().split("\n").map(JSON.parse);
const sr = L.filter(x=>x.event==="section-read");
const noc = new Set(sr.filter(x=>x.reason==="no-card").map(x=>x.sessionId));
const child = new Set(L.filter(x=>x.event==="bind-probe" && x.reason==="child-without-identity").map(x=>x.sessionId));
console.log("noCard sessions=", noc.size, "childWithoutIdentity=", child.size, "overlap=", [...noc].filter(s=>child.has(s)).length);
console.log("noCardNOTchild=", [...noc].filter(s=>!child.has(s)).slice(0,5));
