const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
console.log('ARCHIVE_COLS', all("select name from pragma_table_info('l1_archive')").map(r=>r.name).join(','));
const T='team-2k12lgb650',U='usr-2m7b1144d9';
console.log('ARCH_BY_DAY', JSON.stringify(all("select reason,count(*) n from l1_archive where team_id=? group by reason",T)));
console.log('ARCH_LAST', JSON.stringify(all("select record_id,reason from l1_archive where team_id=? order by rowid desc limit 3",T)));
console.log('L1_RECENT_MERGED', JSON.stringify(all("select record_id,version,created_time from l1_records where team_id=? and version>0 order by created_time desc limit 5",T)));
