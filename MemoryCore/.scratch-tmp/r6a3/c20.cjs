const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const ids=['m_f2c8d853a8f64726e99a4383','m_b76af82a79b5b02750943cfa','m_1795160901488_c86257a3','m_d17f71aae4e615befeb551ea','m_1795153368634_58fd7c71','m_79b3f9cfe11b732677487867'];
for(const id of ids){
  const live=all("select record_id,version,updated_time from l1_records where record_id=?",id)[0];
  const arch=all("select record_id,archived_at,reason from l1_archive where record_id=?",id);
  const edges=all("select source_id,target_id,type,strength from l1_links where source_id=? or target_id=?",id,id);
  console.log(id,'LIVE='+JSON.stringify(live||null),'ARCH='+JSON.stringify(arch),'EDGES='+edges.length, JSON.stringify(edges.slice(0,3)));
}
console.log('archived_1120', JSON.stringify(all("select count(*) n from l1_archive where archived_at>'2026-11-20'")));
console.log('l1_1120', JSON.stringify(all("select count(*) n from l1_records where created_time>'2026-11-20'")));
console.log('similar_edges_1120', JSON.stringify(all("select count(*) n from l1_links where type='similar' and created_at>'2026-11-20'")));
