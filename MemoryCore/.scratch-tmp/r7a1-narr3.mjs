
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const latest = db.prepare("SELECT id,ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC, id DESC LIMIT 1").get(T.team,T.user,T.agent);
const p = JSON.parse(latest.payload_json);
console.log("LATEST", latest.id, latest.version, latest.ts, "chars", p.chars, "hash", p.hash);
const txt = String(p.text||"");
const L2 = "我起手是在业务工程里改现成的逻辑，按他点的位置补规则、补按钮";
const nar = db.prepare("SELECT item_id,state,valid_to,substr(text,1,60) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='narrative'").all(T.team,T.user,T.agent);
for (const n of nar) console.log("NARR_ROW", JSON.stringify(n));
console.log("L2_IN_CARD", txt.includes(L2.slice(0,20)));
const hit = db.prepare("SELECT item_id,layer,state,substr(text,1,80) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND text LIKE ?").all(T.team,T.user,T.agent, "%我起手是在业务工程里改现成的逻辑%");
console.log("L2_SOURCE", JSON.stringify(hit));
db.close();
