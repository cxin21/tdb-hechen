
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
const rels=all("SELECT rel_id,subj_key,obj_key,obj_name,status,evidence_json,event_id FROM soul_person_relation");
const persons=new Map(all("SELECT person_key,display_name FROM soul_person").map(r=>[r.person_key,r.display_name]));
for(const r of rels){
  console.log(r.rel_id, "subj:", r.subj_key, persons.get(r.subj_key) ?? "MISSING", "| obj:", r.obj_key, persons.get(r.obj_key) ?? "MISSING", "| obj_name:", r.obj_name, "| ev:", String(r.evidence_json).slice(0,80), "| event_id:", r.event_id);
}
console.log("PERSON_KEYS_SAMPLE",JSON.stringify([...persons.keys()].filter(k=>k.startsWith("p_name_")).slice(0,20)));
db.close();
