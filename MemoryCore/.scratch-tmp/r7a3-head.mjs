
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const rows = db.prepare("SELECT r.record_id,r.session_id,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.valid_end IS NULL OR r.valid_end=''").all();
const bySess=new Map();
for(const r of rows){const k=r.session_id||""; if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r);}
let ge95=0, ge82=0;
for(const arr of bySess.values()){for(let i=0;i<arr.length;i++)for(let j=i+1;j<arr.length;j++){const c=cos(toVec(arr[i].embedding),toVec(arr[j].embedding)); if(c>=0.82)ge82++; if(c>=0.95)ge95++;}}
console.log("LIVE_ROWS",rows.length,"LIVE_GE082",ge82,"LIVE_GE095",ge95);
console.log("ARCHIVE_REASONS",JSON.stringify(db.prepare("SELECT reason,COUNT(*) c FROM l1_archive GROUP BY reason ORDER BY c DESC").all()));
console.log("REL",JSON.stringify(db.prepare("SELECT status,tense,CASE WHEN valid_to IS NULL THEN 'open' ELSE 'closed' END v,COUNT(*) c FROM soul_person_relation GROUP BY status,tense,v").all()));
console.log("PERSONA",JSON.stringify(db.prepare("SELECT state,COUNT(*) c FROM soul_persona GROUP BY state").all()));
console.log("COUNTS",JSON.stringify({l1:db.prepare("SELECT COUNT(*) c FROM l1_records").get(),arc:db.prepare("SELECT COUNT(*) c FROM l1_archive").get(),links:db.prepare("SELECT COUNT(*) c FROM l1_links").get()}));
