
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const q = (sql,...a)=>db.prepare(sql).all(T.team,T.user,T.agent,...a);
console.log("NEW_ROWS", JSON.stringify(q("SELECT item_id, layer, state, valid_from, valid_to, created_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND created_at >= '2026-11-20' ORDER BY created_at DESC LIMIT 12").map(r=>({id:r.item_id.slice(0,28), st:r.state, vf:r.valid_from, vt:r.valid_to, c:String(r.created_at).slice(0,19)}))));
console.log("VF_COVERAGE", JSON.stringify(q("SELECT substrate, n, vf FROM (SELECT 'all' substrate, COUNT(*) n, SUM(CASE WHEN valid_from IS NOT NULL AND valid_from<>'' THEN 1 ELSE 0 END) vf FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?)")));
console.log("NARRATIVE", JSON.stringify(q("SELECT chapter_id, status, length(text) len, substr(text,1,400) t, updated_at FROM soul_narrative WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY updated_at DESC LIMIT 4")));
db.close();
