import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT item_id, layer, state, valid_to, meta_json FROM soul_persona").all();
let colOnly=0, metaOnly=0, both=0, neither=0; const samples=[];
for (const r of rows) {
  let meta = {}; try { meta = JSON.parse(r.meta_json||"{}"); } catch {}
  const mvt = typeof meta.validTo === "string" && meta.validTo !== "" ? meta.validTo : null;
  const cvt = typeof r.valid_to === "string" && r.valid_to !== "" ? r.valid_to : null;
  if (cvt && mvt) { both++; if (samples.length<3 && cvt !== mvt) samples.push({id:r.item_id,col:cvt,meta:mvt}); }
  else if (cvt) colOnly++;
  else if (mvt) { metaOnly++; if (samples.length<6) samples.push({id:r.item_id,state:r.state,col:null,meta:mvt}); }
  else neither++;
}
console.log(JSON.stringify({total:rows.length, both, colOnly, metaOnly, neither, mismatchSamples:samples}, null, 1));
db.close();
