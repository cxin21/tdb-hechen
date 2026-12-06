
const {DatabaseSync}=require("node:sqlite");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const q=(s,...a)=>db.prepare(s).all(...a);
const rows=q("SELECT team_id,user_id,agent_id,label,valence,arousal,intensity,half_life_hours,updated_at FROM soul_mood_state ORDER BY updated_at DESC");
console.log("=== soul_mood_state ===");
for (const r of rows) {
  const st=q("SELECT valence,arousal,baseline_valence,baseline_arousal,sample_count,emotion_label,emotion_intensity,emotion_at,updated_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?",r.team_id,r.user_id,r.agent_id)[0];
  console.log(JSON.stringify(r), "\n   soul_state:", JSON.stringify(st));
}
console.log("=== tenants with sample_count>0: mood_events ===");
for (const r of rows) {
  const st=q("SELECT sample_count FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?",r.team_id,r.user_id,r.agent_id)[0];
  if (!st || !(st.sample_count>0)) continue;
  const ev=q("SELECT at,kind,label,delta_valence,note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at",r.team_id,r.user_id,r.agent_id);
  console.log("---",r.team_id+"/"+r.agent_id,"sampleCount="+st.sample_count,"events="+ev.length);
  for (const e of ev.slice(-8)) console.log("   ",JSON.stringify(e));
  const em=q("SELECT at,label,valence,intensity,episode_id FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at",r.team_id,r.user_id,r.agent_id);
  console.log("   emotions:",em.length, JSON.stringify(em.slice(0,6)));
}
