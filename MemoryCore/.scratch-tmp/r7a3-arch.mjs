
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT reason, substr(archived_at,1,10) d, COUNT(*) c FROM l1_archive GROUP BY reason, d ORDER BY d").all();
const byReason = {};
for(const r of rows){ (byReason[r.reason] ||= []).push(r.d+":"+r.c); }
for(const k of Object.keys(byReason)) console.log("REASON",k,"=>",byReason[k].join(" "));
const g = db.prepare("SELECT substr(created_at,1,10) d, COUNT(*) c FROM l1_links WHERE type='similar' AND strength=1 GROUP BY d ORDER BY d").all();
console.log("MERGE_EDGE_BY_DAY", g.map(r=>r.d+":"+r.c).join(" "));
