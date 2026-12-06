const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
console.log('TABLES_L0',JSON.stringify(all("select name,type from sqlite_master where name like 'l0%'")));
console.log('L0VEC_ROWS',JSON.stringify(all("select count(*) n from l0_vec")));
