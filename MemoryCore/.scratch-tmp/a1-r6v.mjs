
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("=== O1. daily admits vs prefilter/gate codes ===");
const adm = Object.fromEntries(q("SELECT substr(at,1,10) d, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='admit' GROUP BY d",T.team_id,T.user_id,T.agent_id).map(r=>[r.d,r.c]));
const pf = {};
for (const r of q("SELECT day, code, sum(count) c FROM soul_gate_stats WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY day, code",T.team_id,T.user_id,T.agent_id)) { pf[r.day]=pf[r.day]||{}; pf[r.day][r.code]=r.c; }
const days=[...new Set([...Object.keys(adm),...Object.keys(pf)])].sort();
for(const d of days) console.log(d, "admits="+(adm[d]||0), JSON.stringify(pf[d]||{}));
console.log("\n=== O2. episodes per day + with layers ===");
for (const r of q("SELECT day, count(*) c, sum(case when layers_json IS NOT NULL AND layers_json<>'[]' then 1 else 0 end) wl, sum(case when archived_at IS NOT NULL then 1 else 0 end) arch FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY day ORDER BY day DESC LIMIT 12",T.team_id,T.user_id,T.agent_id)) console.log(r.day, "ep="+r.c, "withLayers="+r.wl, "archived="+r.arch);
db.close();
