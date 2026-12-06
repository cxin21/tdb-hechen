
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...a)=>db.prepare(s).all(...a);
const ev=q("SELECT at,kind,delta_valence,delta_arousal FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at",T,U,A);
// gap-based estimate of decay actually applied (deviation shrinks by 2^(-dt/48))
const HL=48, dev0=0.47667596433742565;
let dev=0, decayTotal=0, decayLogged=0, gaps=0, last=null;
for (const e of ev) {
  const t=Date.parse(e.at);
  if (last!=null){ const dt=(t-last)/3600000; const f=Math.pow(2,-dt/HL); decayTotal += Math.abs(dev)*(1-f); gaps++; }
  dev += e.delta_valence;
  if (e.kind==="decay") decayLogged += e.delta_valence;
  last=t;
}
console.log(JSON.stringify({rows:ev.length, sumDelta:ev.reduce((s,e)=>s+e.delta_valence,0), decayLogged, gaps, decayEstimated:decayTotal, first:ev[0].at, last:ev[ev.length-1].at},null,1));
db.close();
