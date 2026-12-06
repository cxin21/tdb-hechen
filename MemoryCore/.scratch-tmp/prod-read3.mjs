import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:e.message.slice(0,60)}]}};
const T=["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const out={};
out.gateByDay=q("select day, code, sum(count) c from soul_gate_stats where team_id=? and user_id=? and agent_id=? and code in ('stance_missing','dilemma_missing','episode_missing','insufficient_evidence') group by day,code order by day desc limit 16",...T);
out.ledger=q("select at, action, layer, substr(coalesce(reason,''),1,50) reason, substr(coalesce(gates_json,''),1,70) gates, substr(coalesce(evidence_json,''),1,60) ev from soul_ledger where team_id=? and user_id=? and agent_id=? and action in ('update','drift','admit') order by at desc limit 6",...T);
try{
const lines=fs.readFileSync("D:/TDB/data/logs/persona-injection.jsonl","utf8").trim().split("\n").slice(-6);
out.journal=lines.map(l=>{try{const j=JSON.parse(l);return {kind:j.kind,reason:j.reason??null,card:j.cardVersion??j.card_version??null,section:j.section??null,hasHash:Boolean(j.hash??j.cardHash),at:j.at??j.ts??null}}catch(e){return {bad:true}}});
}catch(e){out.journal="ERR "+e.message}
console.log(JSON.stringify(out,null,1).slice(0,3500));
