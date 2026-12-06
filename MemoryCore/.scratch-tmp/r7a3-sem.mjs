
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import fs from "node:fs";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const rows = db.prepare("SELECT r.record_id,r.content,r.session_id,r.type,r.source_message_ids,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.valid_end IS NULL OR r.valid_end=''").all();
const bySess=new Map();
for(const r of rows){ const k=r.session_id||""; if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r); }
const pairs=[];
for(const [sess,arr] of bySess){ for(let i=0;i<arr.length;i++) for(let j=i+1;j<arr.length;j++){ const c=cos(toVec(arr[i].embedding),toVec(arr[j].embedding)); if(c>=0.95) pairs.push({a:arr[i],b:arr[j],c}); } }
const norm=(s)=>String(s).replace(/[\s\p{P}]/gu,"");
let contain=0, sameMsg=0, ident=0, ldiff=[];
for(const p of pairs){ const A=norm(p.a.content), B=norm(p.b.content);
  if(A===B) ident++;
  else if(A.includes(B)||B.includes(A)) contain++;
  const r=Math.min(A.length,B.length)/Math.max(A.length,B.length); ldiff.push(r);
  if(p.a.source_message_ids && p.a.source_message_ids===p.b.source_message_ids) sameMsg++;
}
ldiff.sort((x,y)=>x-y);
console.log("PAIRS",pairs.length,"IDENT",ident,"CONTAIN",contain,"SAME_MSG",sameMsg,
  "PREFIX_RATIO_MIN",ldiff[0].toFixed(2),"MEDIAN",ldiff[Math.floor(ldiff.length/2)].toFixed(2),"MAX",ldiff[ldiff.length-1].toFixed(2));
// journal surfacing
const jdir="D:/TDB/data/logs/recall/";
const blob=fs.readdirSync(jdir).filter(f=>f.startsWith("recall-journal-team-2k12lgb650-agt-2m7buribzz")).map(f=>fs.readFileSync(jdir+f,"utf8")).join("\n");
let both=0,any=0;
for(const p of pairs){ const a=blob.includes(p.a.record_id)||blob.includes(norm(p.a.content).slice(0,20)); const b=blob.includes(p.b.record_id)||blob.includes(norm(p.b.content).slice(0,20)); if(a&&b)both++; if(a||b)any++; }
console.log("PAIR_SURFACED any="+any+" both="+both+" of "+pairs.length);
// length distribution
const lens=pairs.map(p=>[String(p.a.content).length,String(p.b.content).length]);
console.log("LEN_SAMPLE",JSON.stringify(lens.slice(0,5)));
