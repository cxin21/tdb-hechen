
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>{try{return db.prepare(s).all(...p);}catch(e){return [{ERR:e.message}];}};
// all mood events ordered
const ev = q("SELECT at,kind,delta_valence,delta_arousal,note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at ASC",...T);
const bs = q("SELECT baseline_valence,baseline_arousal FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?",...T)[0];
const FIX = Date.parse("2026-11-19T15:52:47.822Z");
// reconstruct approximate valence trajectory: start from first event? use appraisal deltas cumulative w/ decay
let v = bs.baseline_valence, a = bs.baseline_arousal, last = null, totalDecay = 0, totalDecayPost = 0, rows = 0;
for (const e of ev) {
  const t = Date.parse(e.at);
  if (last !== null) {
    const dt = (t-last)/3.6e6;
    const f = Math.pow(0.5, dt/48);
    const d = Math.abs(v - bs.baseline_valence) * (1-f) + Math.abs(a - bs.baseline_arousal)*(1-f);
    totalDecay += d; if (t >= FIX) totalDecayPost += d;
    v = bs.baseline_valence + (v-bs.baseline_valence)*f;
    a = bs.baseline_arousal + (a-bs.baseline_arousal)*f;
  }
  v += e.delta_valence; a += e.delta_arousal;
  last = t;
}
const decayRows = ev.filter(e=>e.kind==='decay');
const ledgerSum = decayRows.reduce((s,e)=>s+e.delta_valence,0);
const regRows = ev.filter(e=>e.kind==='regulation').length;
// arb vs rewriter activity
const arb = q("SELECT at,reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND entry_id LIKE 'arb-%' ORDER BY at DESC LIMIT 12",...T);
const near = arb.map(r=>{
  const t = Date.parse(r.at);
  const rows = q("SELECT action,COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND ABS(strftime('%s',at)-strftime('%s',?))<=120 GROUP BY action",...T,r.at);
  return {at:r.at, reason:r.reason.slice(0,40), within120s:rows};
});
console.log(JSON.stringify({baseline:bs,totalEstimatedDecay:+totalDecay.toFixed(4),postFixEstimate:+totalDecayPost.toFixed(4),ledgerDecayRows:decayRows.length,ledgerSum:+ledgerSum.toFixed(6),lastEvent:ev[ev.length-1].at,near},null,1));
db.close();
