
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:String(e.message)}]}};
const A='agt-2m7buribzz';
const out={};
const ids=[5198,5197,5191];
const rows=q("select id,ts,version,payload_json from soul_snapshots where agent_id=? and id in (5198,5197,5191) order by id desc",A);
const P=rows.map(r=>({id:r.id,ts:r.ts,v:r.version,j:JSON.parse(r.payload_json)}));
const base=P[0];
out.churn=q("select count(*) n, min(ts) mn, max(ts) mx from soul_snapshots where agent_id=? and ts>=? ",A,'2026-11-19T04:51:00.000Z');
out.trait_ledger=q("select at, item_id, substr(reason,1,90) r from soul_ledger where agent_id=? and item_id like 'trait:%' order by at desc limit 8",A);
for(const p of P.slice(1)){
  const a=(base.j.text||'').split('\n'), b=(p.j.text||'').split('\n');
  const d=[]; for(let i=0;i<Math.max(a.length,b.length);i++) if(a[i]!==b[i]) d.push({i,cur:a[i],prev:b[i]});
  out['diff_'+base.id+'_vs_'+p.id]={count:d.length, lines:d.slice(0,12), actsSame: JSON.stringify(base.j.acts)===JSON.stringify(p.j.acts), labelsSame: JSON.stringify(base.j.labels)===JSON.stringify(p.j.labels)};
}
console.log(JSON.stringify(out,null,1));

