
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const nar = db.prepare("SELECT chapter_id,status,title,summary,turning_points_json,lessons_json,version,hash,supersedes_id,period_start,period_end,created_at,salience FROM soul_narrative WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY version").all(T.team,T.user,T.agent);
for (const n of nar) console.log(JSON.stringify({id:n.chapter_id, v:n.version, st:n.status, sup:n.supersedes_id, hash:String(n.hash).slice(0,12), ps:n.period_start, pe:n.period_end, created:String(n.created_at).slice(0,19), sal:n.salience, sumLen:String(n.summary||'').length, sum:String(n.summary||'').slice(0,120), tp:JSON.parse(n.turning_points_json||'[]').length, ls:JSON.parse(n.lessons_json||'[]').length}));
db.close();
