
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const toVec=(v)=>{const b=Buffer.from(v.buffer??v,v.byteOffset??0,v.byteLength??v.length);return new Float32Array(b.buffer,b.byteOffset,Math.floor(b.byteLength/4));};
const cos=(x,y)=>{let d=0,a=0,b=0;for(let i=0;i<x.length;i++){d+=x[i]*y[i];a+=x[i]*x[i];b+=y[i]*y[i];}return d/Math.sqrt(a*b);};
const rows=db.prepare("SELECT record_id,session_id,type,content,source_message_ids,created_time FROM l1_records WHERE (valid_end IS NULL OR valid_end='')").all();
const bySess=new Map(); for(const r of rows){const k=String(r.session_id||""); if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r);}
const vc=new Map(); const vec=(id)=>{if(vc.has(id))return vc.get(id);const r=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(id);const v=r?toVec(r.embedding):null;vc.set(id,v);return v;};
const norm=(s)=>String(s).replace(/\s+/g,"").replace(/[，。、；：""''（）()「」]/g,"");
const hits=[];
for(const [sess,g] of bySess){ if(g.length<2)continue;
  for(let i=0;i<g.length;i++){const vi=vec(g[i].record_id);
    for(let j=i+1;j<g.length;j++){const vj=vec(g[j].record_id); if(!vi||!vj)continue; const c=cos(vi,vj); if(c<0.95)continue;
      hits.push({c:+c.toFixed(4),sess:String(sess).slice(0,20),type:g[i].type,ident:norm(g[i].content)===norm(g[j].content),msgEq:String(g[i].source_message_ids)===String(g[j].source_message_ids),
        A:g[i].record_id,B:g[j].record_id,ca:g[i].created_time,cb:g[j].created_time,a:String(g[i].content).slice(0,85).replace(/\s+/g," "),b:String(g[j].content).slice(0,85).replace(/\s+/g," ")});}}
}
console.log("GE95_TOTAL",hits.length,"IDENTICAL",hits.filter(h=>h.ident).length,"MSG_EQ",hits.filter(h=>h.msgEq).length,"IDENT_OR_MSG",hits.filter(h=>h.ident||h.msgEq).length);
const byDay={}; for(const h of hits){const d=String(h.ca).slice(0,10)+"~"+String(h.cb).slice(0,10); byDay[d]=(byDay[d]||0)+1;}
console.log("BY_CREATED_PAIR",JSON.stringify(Object.entries(byDay).sort((x,y)=>y[1]-x[1]).slice(0,6)));
hits.sort((x,y)=>y.c-x.c);
for(const h of hits.slice(0,8)) console.log("H",JSON.stringify({c:h.c,ident:h.ident,msgEq:h.msgEq,A:h.A,B:h.B,ca:h.ca,cb:h.cb,a:h.a,b:h.b}));
db.close();
