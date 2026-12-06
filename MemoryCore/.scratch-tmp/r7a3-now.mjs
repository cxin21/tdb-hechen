
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
// scene blocks
const dir = "D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/scene_blocks";
const files = readdirSync(dir).filter(f=>f.endsWith(".md"));
let empty=0, over=0; const detail=[];
for(const f of files){ const raw=readFileSync(dir+"/"+f,"utf8"); const m=raw.split(/^## 主张\s*$/m)[1]||""; const claimBody=(m.split(/^## /m)[0]||"").trim(); const lines=claimBody.split("\n").filter(l=>l.trim().startsWith("-")); if(lines.length===0) empty++; const b=Buffer.byteLength(raw,"utf8"); if(b>4096) over++; detail.push([f.slice(0,26), lines.length, b]); }
console.log("SCENE", JSON.stringify({files:files.length, claimsEmpty:empty, over4096:over}));
for(const d of detail) console.log("  ", d.join(" | "));
// relations
console.log("REL", JSON.stringify(db.prepare("SELECT status,tense,COUNT(*) c, SUM(CASE WHEN valid_to IS NULL OR valid_to='' THEN 1 ELSE 0 END) open FROM soul_person_relation GROUP BY status,tense").all()));
// archive reasons
console.log("ARCH", JSON.stringify(db.prepare("SELECT reason,COUNT(*) c FROM l1_archive GROUP BY reason").all()));
// both-alive GE95 with own vectors
const rows = db.prepare("SELECT r.record_id,r.session_id,r.source_message_ids,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.valid_end IS NULL OR r.valid_end=''").all();
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const byS=new Map(); for(const r of rows){const k=r.session_id||""; if(!byS.has(k))byS.set(k,[]); byS.get(k).push(r);}
let ge85=0, ge95=0, msgEq=0;
for(const arr of byS.values())for(let i=0;i<arr.length;i++)for(let j=i+1;j<arr.length;j++){const c=cos(toVec(arr[i].embedding),toVec(arr[j].embedding)); if(c>=0.82)ge85++; if(c>=0.95){ge95++; if(arr[i].source_message_ids===arr[j].source_message_ids)msgEq++;}}
console.log("LIVE", JSON.stringify({rows:rows.length, ge082:ge85, ge095:ge95, ge095_msgEq:msgEq}));
console.log("TABLES", JSON.stringify(db.prepare("SELECT (SELECT COUNT(*) FROM l1_records) rec,(SELECT COUNT(*) FROM l1_archive) arc,(SELECT COUNT(*) FROM l1_links) lk").get()));
