
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const ids = readFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/harddel2.txt","utf8").split(/\s+/).filter(Boolean);
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const qr = db.prepare("SELECT 1 FROM l1_records WHERE record_id=?");
const qa = db.prepare("SELECT reason,archived_at FROM l1_archive WHERE record_id=?");
let inRec=0, inArc=0, gone=0; const goneIds=[];
for(const id of ids){ if(qr.get(id)) inRec++; else { const a=qa.get(id); if(a) inArc++; else { gone++; goneIds.push(id);} } }
console.log(JSON.stringify({total:ids.length, inRec, inArc, gone, goneSample:goneIds.slice(0,5)}));
