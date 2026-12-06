
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...a)=>db.prepare(s).all(...a);
const ev=q("SELECT at,kind,delta_valence,delta_arousal FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at",T,U,A);
const st=q("SELECT valence,arousal,baseline_valence,baseline_arousal,updated_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?",T,U,A)[0];
const clamp=(n)=>Math.min(1,Math.max(0,n));
function replay(skipDecay){
  let v=null,a=null,last=null;
  const bv=st.baseline_valence, ba=st.baseline_arousal;
  for(const e of ev){
    const t=Date.parse(e.at);
    if(v===null){ v=bv+ (e.kind==="decay"?0:e.delta_valence); a=ba+(e.kind==="decay"?0:e.delta_arousal); last=t; continue; }
    const f=Math.pow(2,-((t-last)/3600000)/48);
    v=bv+(v-bv)*f; a=ba+(a-ba)*f;
    if(!(skipDecay && e.kind==="decay")){ v+=e.delta_valence; a+=e.delta_arousal; }
    v=clamp(v); a=clamp(a); last=t;
  }
  return {v,a};
}
console.log(JSON.stringify({
 stored:{v:st.valence,a:st.arousal,bv:st.baseline_valence,ba:st.baseline_arousal,upd:st.updated_at},
 skipDecay: replay(true),
 withDecay: replay(false),
},null,1));
db.close();
