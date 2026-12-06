
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const ep=db.prepare("SELECT COUNT(*) c, MIN(at) mn, MAX(at) mx FROM soul_episodes").get();
console.log("EPISODES",JSON.stringify(ep));
const kinds=db.prepare("SELECT kind, COUNT(*) c FROM soul_episodes GROUP BY kind").all();
console.log("EP_KINDS",JSON.stringify(kinds));
// persona evidence ids referencing episodes
const rows=db.prepare("SELECT item_id, layer, state, valid_to, meta_json FROM soul_persona").all();
let epRefs=0, epMissing=0, sample=[];
const epExists=new Set(db.prepare("SELECT episode_id FROM soul_episodes").all().map(r=>r.episode_id));
for(const r of rows){
  let meta={}; try{meta=JSON.parse(r.meta_json||"{}");}catch{}
  const ids=[...(meta.evidence||[]).map(e=>e.recordId||e.id), ...(meta.evidenceIds||[])];
  for(const id of ids){ if(typeof id!=="string") continue; if(id.startsWith("ep-")||id.startsWith("episode")){ epRefs++; if(!epExists.has(id)){ epMissing++; if(sample.length<5)sample.push([r.item_id,r.state,r.valid_to,id]); } } }
}
console.log("PERSONA_EPISODE_REFS",epRefs,"MISSING",epMissing,"SAMPLE",JSON.stringify(sample));
