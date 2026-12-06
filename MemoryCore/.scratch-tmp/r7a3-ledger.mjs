
import fs from "node:fs";
const p="D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl";
const lines=fs.readFileSync(p,"utf8").trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
console.log("LEDGER rows", lines.length);
const withDropped=lines.filter(l=>l.droppedClaims>0||l.droppedEvents>0);
console.log("rowsWithDropped", withDropped.length);
console.log("first", JSON.stringify(lines[0]).slice(0,300));
console.log("last", JSON.stringify(lines[lines.length-1]).slice(0,300));
const byBlock={};
for(const l of lines){ byBlock[l.block]=byBlock[l.block]||{n:0,dC:0,dE:0}; byBlock[l.block].n++; byBlock[l.block].dC+=l.droppedClaims||0; byBlock[l.block].dE+=l.droppedEvents||0; }
console.log("BLOCKS", JSON.stringify(Object.entries(byBlock).slice(0,20)));
