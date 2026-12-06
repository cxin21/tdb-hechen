const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const out={};
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
out.l1_cols=all("select name from pragma_table_info('l1_records')").map(r=>r.name);
out.l0_cols=all("select name from pragma_table_info('l0_conversations')").map(r=>r.name);
console.log(JSON.stringify(out,null,1));
