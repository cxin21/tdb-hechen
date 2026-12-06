
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const s = db.prepare("SELECT * FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.team,T.user,T.agent);
const m = db.prepare("SELECT * FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.team,T.user,T.agent);
const ps = db.prepare("SELECT * FROM soul_person_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T.team,T.user,T.agent);
console.log("STATE", JSON.stringify(s));
console.log("MOOD", JSON.stringify(m));
console.log("PERSON", JSON.stringify(ps));
db.close();
