
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...a)=>db.prepare(s).all(...a);
const out={};
out.episodeCols=q("PRAGMA table_info(soul_episodes)").map(c=>c.name);
out.epCount=q("SELECT COUNT(*) n FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=?",T,U,A);
out.epByKind=q("SELECT kind, COUNT(*) n FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY kind ORDER BY n DESC",T,U,A);
out.emoCount=q("SELECT COUNT(*) n FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=?",T,U,A);
out.emoByTemplate=q("SELECT template_version, COUNT(*) n FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY template_version",T,U,A);
out.moodEvents=q("SELECT kind, COUNT(*) n FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY kind",T,U,A);
out.epRecent=q("SELECT kind, COUNT(*) n FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? AND at > '2026-11-18' GROUP BY kind ORDER BY n DESC",T,U,A);
db.close();
console.log(JSON.stringify(out,null,1));
