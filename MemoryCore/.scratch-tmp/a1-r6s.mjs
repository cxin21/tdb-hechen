
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("=== N1. last admit per layer (is growth frozen?) ===");
for (const r of q("SELECT layer, count(*) c, max(at) mx FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='admit' GROUP BY layer ORDER BY mx DESC",T.team_id,T.user_id,T.agent_id)) console.log(r.layer, "admits="+r.c, "last="+r.mx);
console.log("\n=== N2. admits after 2026-11-18T23:42 ===");
console.log(q("SELECT layer, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='admit' AND at>? GROUP BY layer",T.team_id,T.user_id,T.agent_id,"2026-11-18T23:42:28Z"));
console.log("\n=== N3. text-changing updates by day (after_hash != before_hash) ===");
for (const r of q(`SELECT substr(at,1,10) d, layer, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='update' AND before_hash IS NOT NULL AND before_hash<>after_hash GROUP BY d, layer ORDER BY d DESC LIMIT 20`,T.team_id,T.user_id,T.agent_id)) console.log(r.d, r.layer, "c="+r.c);
console.log("\n=== N4. restart window snapshots 5218-5224 ===");
for (const r of q("SELECT id, ts, version, length(text) tlen, substr(content_hash,1,10) h FROM (SELECT id, ts, version, content_hash, json_extract(payload_json,'$.text') text FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 12) ORDER BY ts",T.team_id,T.user_id,T.agent_id)) console.log(r.id, r.ts, "v"+r.version, "len="+r.tlen, r.h);
db.close();
