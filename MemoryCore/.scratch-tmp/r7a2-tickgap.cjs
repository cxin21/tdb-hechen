
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const rows = db.prepare("SELECT ts FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts ASC").all(T,U,A);
const gaps=[]; for(let i=1;i<rows.length;i++){const d=(Date.parse(rows[i].ts)-Date.parse(rows[i-1].ts))/3.6e6; gapsofpush(d);}
function gapsofpush(d){gaps.push(d);}
gaps.sort((a,b)=>a-b);
const q=p=>gaps[Math.min(gaps.length-1,Math.floor(p*gaps.length))];
console.log("snapshots count", rows.length, "first", rows[0]?.ts, "last", rows.at(-1)?.ts);
console.log("gap hours p50/p75/p90/p95/p99/max", q(.5)?.toFixed(3), q(.75)?.toFixed(3), q(.9)?.toFixed(3), q(.95)?.toFixed(3), q(.99)?.toFixed(3), gaps.at(-1)?.toFixed(3));
console.log("gaps > 0.5h count", gaps.filter(g=>g>0.5).length);
console.log("top10 gaps", gaps.slice(-10).map(g=>g.toFixed(2)).join(","));
const big=gaps.filter(g=>g>0.5);
console.log("big gaps", JSON.stringify(big.map(g=>+g.toFixed(2))));
// also list timestamps around the big gaps
for(let i=1;i<rows.length;i++){const d=(Date.parse(rows[i].ts)-Date.parse(rows[i-1].ts))/3.6e6; if(d>0.5) console.log("GAP", rows[i-1].ts, "->", rows[i].ts, d.toFixed(2)+"h");}
