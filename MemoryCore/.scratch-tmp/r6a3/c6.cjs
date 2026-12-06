const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const out={};
const all=(sql,...p)=>{try{return d.prepare(sql).all(...p)}catch(e){return [{error:String(e.message)}]}};
out.snap_cols=all("select name,type from pragma_table_info('soul_snapshots')");
out.ledger_cols=all("select name from pragma_table_info('soul_ledger')");
out.snap_count=all("select count(*) c from soul_snapshots");
console.log(JSON.stringify(out,null,1));