
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("=== O1. admits per day (all layers) vs prefilter counts per day ===");
const admits = q("SELECT substr(at,1,10) d, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='admit' GROUP BY d",T.team_id,T.user_id,T.agent_id);
const pf = q("SELECT substr(at,1,10) d, code, count(*) c FROM soul_gate_stats WHERE team_id=? AND user_id=? AND agent_id=? AND code LIKE 'prefilter%' GROUP BY d, code",T.team_id,T.user_id,T.agent_id);
const adm = Object.fromEntries(admits.map(r=>[r.d,r.c]));
const pfMap = {};
for (const r of pf) { pfMap[r.d] = pfMap[r.d] || {}; pfMap[r.d][r.code] = r.c; }
const days = [...new Set([...Object.keys(adm), ...Object.keys(pfMap)])].sort();
for (const d of days) console.log(d, "admits="+(adm[d]||0), JSON.stringify(pfMap[d]||{}));
console.log("\n=== O2. episodes per day (is there fresh evidence at all?) ===");
for (const r of q("SELECT substr(at,1,10) d, count(*) c FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY d ORDER BY d DESC LIMIT 12",T.team_id,T.user_id,T.agent_id)) console.log(r.d, "episodes="+r.c);
console.log("\n=== O3. episodes 11-19/11-20 with layers field ===");
for (const r of q("SELECT substr(at,1,10) d, count(*) c, sum(case when layers_json IS NOT NULL AND layers_json<>'[]' then 1 else 0 end) withLayers FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? AND at>='2026-11-18' GROUP BY d",T.team_id,T.user_id,T.agent_id)) console.log(r.d, "ep="+r.c, "withLayers="+r.withLayers);
db.close();
