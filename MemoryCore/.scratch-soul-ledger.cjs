const {DatabaseSync}=require("node:sqlite");
const db=new DatabaseSync(process.argv[2],{readOnly:true});
const a=db.prepare("select layer,action,count(*) n,count(distinct item_id) ids from soul_ledger group by layer,action order by layer,action").all();
for(const r of a) console.log(r.layer, r.action, r.n+"/"+r.ids);
console.log("-- persona --");
for(const r of db.prepare("select layer,state,count(*) n from soul_persona group by layer,state order by layer,state").all()) console.log(r.layer,r.state,r.n);
console.log("-- ledger total --", db.prepare("select count(*) c from soul_ledger").get().c);
