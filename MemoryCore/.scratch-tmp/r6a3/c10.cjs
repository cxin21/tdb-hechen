const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const all=(s,...p)=>d.prepare(s).all(...p);
const out={};
out.pairs=all("select item_id, layer, state, weight, text from soul_persona where team_id=? and user_id=? and agent_id=? and item_id in ('self:hx-93020c357f48','self:hx-ddd7919fd352','relationship:hx-acd97cdad0af','relationship:hx-f5b772d9e211','voice:1fc6fe6c5c5ecf47','voice:33dd1922b1b64e67')",T,U,A);
for(const k of ['生产库只读','同一结论被追问','我先给结论或先说边界','技能我一条都用不了']){
  out['hit_'+k]=all("select item_id, layer, state, valid_to is null vn from soul_persona where team_id=? and user_id=? and agent_id=? and instr(text,?)>0",T,U,A,k);
}
console.log(JSON.stringify(out,null,1));
