const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
console.log('L1VEC_COLS',all("select name from pragma_table_info('l1_vec')").map(r=>r.name).join(','));
const ids=['m_1795160901488_c86257a3','m_d17f71aae4e615befeb551ea'];
for(const id of ids){
  const v=all("select rowid from l1_vec where rowid in (select rowid from l1_fts where record_id=?)",id);
  console.log('VEC',id,JSON.stringify(v).slice(0,200));
}
console.log('META_PAIR',JSON.stringify(all("select record_id,substr(metadata_json,1,200) m from l1_records where record_id in (?,?)",ids[0],ids[1])));
console.log('L0HI',JSON.stringify(all("select count(*) n from l0_conversations where team_id='team-2k12lgb650'")));
