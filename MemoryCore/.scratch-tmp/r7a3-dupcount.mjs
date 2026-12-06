
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const pairs=db.prepare(`SELECT s.record_id sid,t.record_id tid,s.content sc,t.content tc,s.created_time cs FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (s.valid_end IS NULL OR s.valid_end='') AND (t.valid_end IS NULL OR t.valid_end='')`).all();
const rows=new Set(); const tgt=new Set();
const sameMsg=db.prepare("SELECT source_message_ids FROM l1_records WHERE record_id=?");
let identMsg=0;
for(const p of pairs){ rows.add(p.sid); rows.add(p.tid); tgt.add(p.tid);
  try{ const a=sameMsg.get(p.sid), b=sameMsg.get(p.tid); if(a&&b&&a.source_message_ids&&a.source_message_ids===b.source_message_ids) identMsg++; }catch{}
}
const live=db.prepare("SELECT COUNT(*) c FROM l1_records WHERE valid_end IS NULL OR valid_end=''").get();
console.log("PAIRS",pairs.length,"DISTINCT_ROWS_INVOLVED",rows.size,"DISTINCT_TARGETS",tgt.size,"LIVE",live.c,"SAME_SOURCE_MSG",identMsg);
// near-dup rows by content equality after normalization
const all=db.prepare("SELECT record_id,content FROM l1_records WHERE valid_end IS NULL OR valid_end=''").all();
const norm=(s)=>String(s).replace(/\s+/g,"").replace(/[，。、；：""''（）]/g,"");
const m=new Map(); for(const r of all){const k=norm(r.content); m.set(k,(m.get(k)||0)+1);}
let exactDupGroups=0, exactDupRows=0;
for(const [k,c] of m) if(c>1){exactDupGroups++; exactDupRows+=c;}
console.log("LIVE_EXACT_DUP_AFTER_NORMALIZE groups",exactDupGroups,"rows",exactDupRows);
db.close();
