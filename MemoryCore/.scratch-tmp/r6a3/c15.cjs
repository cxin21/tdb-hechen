const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
function norm(s){return String(s||'').toLowerCase().replace(/[\s\u3000]+/g,'');}
function bg(s){const o=new Set();for(let i=0;i<s.length-1;i++)o.add(s.slice(i,i+2));if(s.length===1)o.add(s);return o;}
function jac(a,b){if(!a.size&&!b.size)return 1;let i=0;for(const x of a)if(b.has(x))i++;return i/(a.size+b.size-i);}
const rows=d.prepare("select item_id, layer, state, text from soul_persona where team_id=? and user_id=? and agent_id=? and state in ('active','degraded')").all(T,U,A);
const byL={};for(const r of rows){(byL[r.layer]=byL[r.layer]||[]).push(r);}
const dist={};
for(const [layer,list] of Object.entries(byL)){
  const sets=list.map(r=>bg(norm(r.text)));
  const buckets={ge085:0,ge070:0,ge060:0,ge050:0,total:0};
  for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
    const s=jac(sets[i],sets[j]);buckets.total++;
    if(s>=0.85)buckets.ge085++; if(s>=0.70)buckets.ge070++; if(s>=0.60)buckets.ge060++; if(s>=0.50)buckets.ge050++;
  }
  dist[layer]=buckets;
}
console.log(JSON.stringify(dist,null,1));
const tbls=d.prepare("select name from sqlite_master where type='table' order by name").all().map(r=>r.name);
console.log('TABLES',JSON.stringify(tbls));
