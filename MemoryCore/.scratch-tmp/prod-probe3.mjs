import { DatabaseSync } from "node:sqlite";
const T = ["team-2k12lgb650", "usr-2m7b1144d9", "agt-2m7buribzz"];
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
console.log("SNAP", JSON.stringify(db.prepare("SELECT version, substr(content_hash,1,12) h, ts, trigger, length(json_extract(payload_json,'$.text')) chars FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY version DESC LIMIT 5").all(...T)));
console.log("HOLD", JSON.stringify(db.prepare("SELECT at, item_id, substr(note,1,80) note FROM soul_ledger WHERE note LIKE '%hold%' ORDER BY at DESC LIMIT 5").all()));
console.log("LAYERS", JSON.stringify(db.prepare("SELECT layer, state, COUNT(*) n, ROUND(SUM(weight),2) w FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY layer, state").all(...T)));
console.log("META_FROZEN", JSON.stringify(db.prepare("SELECT layer, COUNT(*) n FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND json_extract(meta_json,'$.lastDrift.verdict')='freeze' GROUP BY layer").all(...T)));
