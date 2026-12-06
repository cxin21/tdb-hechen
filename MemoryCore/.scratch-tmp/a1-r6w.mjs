
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
const rows = q("SELECT day, count(*) c FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY day ORDER BY day DESC LIMIT 10",T.team_id,T.user_id,T.agent_id);
console.log("episodes by day:", rows.map(r=>r.day+"="+r.c).join(" "));
const all = q("SELECT count(*) c FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=?",T.team_id,T.user_id,T.agent_id)[0].c;
const allAg = q("SELECT agent_id, count(*) c, max(day) mx FROM soul_episodes WHERE team_id=? AND user_id=? GROUP BY agent_id",T.team_id,T.user_id);
console.log("prod episodes total="+all);
console.log("by agent:", JSON.stringify(allAg));
console.log("\nrecent episodes (11-18+):");
for (const r of q("SELECT episode_id, at, kind, substr(title,1,50) t, layers_json, user_stance, agent_stance FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? AND at>='2026-11-19' ORDER BY at DESC LIMIT 10",T.team_id,T.user_id,T.agent_id)) console.log(r.at, r.kind, "|", r.t, "| layers="+r.layers_json, "| u="+String(r.user_stance).slice(0,20), "a="+String(r.agent_stance).slice(0,20));
db.close();
