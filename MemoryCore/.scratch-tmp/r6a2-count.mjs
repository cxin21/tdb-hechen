
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const all=(s,...p)=>db.prepare(s).all(...p);
const appr=all("SELECT at,delta_valence,note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND kind='appraisal' ORDER BY at",T,U,A);
let sumN=0; const ns=[];
for(const r of appr){ const m=String(r.note||"").match(/按 (\d+) 条/); const n=m?Number(m[1]):NaN; ns.push(n); sumN+=Number.isFinite(n)?n:0; }
const epTotal=db.prepare("SELECT count(*) c FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=?").get(T,U,A).c;
const epIntegrated=db.prepare("SELECT count(*) c FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? AND mood_integrated_at IS NOT NULL").get(T,U,A).c;
const byKindInt=all("SELECT kind,count(*) c FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? AND mood_integrated_at IS NOT NULL GROUP BY kind ORDER BY c DESC",T,U,A);
const st=db.prepare("SELECT sample_count FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T,U,A);
const affSrc=all("SELECT affect_source,count(*) c FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY affect_source",T,U,A);
console.log(JSON.stringify({appraisalRows:appr.length, sumN, ns, episodesTotal:epTotal, episodesIntegrated:epIntegrated, byKindInt, sample_count:st.sample_count, affSrc},null,1));
db.close();
