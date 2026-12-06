const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const ids=['m_f2c8d853a8f64726e99a4383','m_b76af82a79b5b02750943cfa','m_1795160901488_c86257a3','m_d17f71aae4e615befeb551ea','m_1795153368634_58fd7c71','m_79b3f9cfe11b732677487867'];
for(const id of ids){
 const r=all("select record_id, content, type, priority, scene_name, created_time, importance, version, metadata_json from l1_records where record_id=?",id)[0];
 if(!r||r.error){console.log('MISS',id);continue}
 console.log('=== '+r.record_id,'ver='+r.version,'prio='+r.priority,'type='+r.type,'created='+r.created_time,'scene='+r.scene_name);
 console.log(' LEN',String(r.content).length);
 console.log(' TXT',String(r.content).slice(0,520).replace(/\n/g,' / '));
 console.log(' META',String(r.metadata_json||'').slice(0,300));
}
console.log('LINKS_TYPES',JSON.stringify(all("select type, count(*) c from l1_links group by type order by c desc limit 10")));
