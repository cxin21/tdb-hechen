
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
const cols=all("PRAGMA table_info(soul_persona)").map(r=>r.name);
console.log("COLS",JSON.stringify(cols));
const rows=all("SELECT * FROM soul_persona");
let withValidTo=0, missingSucc=0; const ex=[];
for(const r of rows){
  const meta=r.meta_json? JSON.parse(r.meta_json): (r.meta? (typeof r.meta==="string"?JSON.parse(r.meta):r.meta): {});
  const vt=r.valid_to ?? r.validTo;
  const sb=meta.supersededBy ?? r.superseded_by;
  if(vt && String(vt)!==""){
    withValidTo++;
    if(!sb){ missingSucc++; if(ex.length<8) ex.push({id:r.item_id??r.itemId, at:r.at, layer:r.layer, vt, text:String(r.text??"").slice(0,50)}); }
  }
}
console.log("ROWS",rows.length,"withValidTo",withValidTo,"missingSupersededBy",missingSucc);
console.log("EX",JSON.stringify(ex));
db.close();
