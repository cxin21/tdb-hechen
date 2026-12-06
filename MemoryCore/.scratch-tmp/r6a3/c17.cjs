const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
function norm(s){return String(s||'').toLowerCase().replace(/[\s\u3000]+/g,'');}
function bg(s){const o=new Set();for(let i=0;i<s.length-1;i++)o.add(s.slice(i,i+2));if(s.length===1)o.add(s);return o;}
function jac(a,b){if(!a.size&&!b.size)return 1;let i=0;for(const x of a)if(b.has(x))i++;return i/(a.size+b.size-i);}
const out={};
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
// values 层（含 frozen）内部相似度
const vals=all("select item_id, state, text from soul_persona where team_id=? and user_id=? and agent_id=? and layer='values'",T,U,A);
const sets=vals.map(r=>bg(norm(r.text)));
let pairs=[];
for(let i=0;i<vals.length;i++)for(let j=i+1;j<vals.length;j++){const s=jac(sets[i],sets[j]);if(s>=0.5)pairs.push({i:vals[i].item_id,j:vals[j].item_id,s:Number(s.toFixed(3))});}
pairs.sort((a,b)=>b.s-a.s);
out.values_pairs_ge05=pairs;
out.values_n=vals.length;
// soul_values 重复
out.sv_status=all("select status, count(*) c from soul_values where team_id=? and user_id=? and agent_id=? group by status",T,U,A);
out.sv_dup_stmt=all("select statement, count(*) c from soul_values where team_id=? and user_id=? and agent_id=? group by statement having c>1",T,U,A);
out.sv_norm=all("select lower(replace(statement,' ','')) s, count(*) c from soul_values where team_id=? and user_id=? and agent_id=? group by s having c>1",T,U,A);
// 今日 invalidate 4 行的后继指针
out.today_inv=all("select p.item_id, p.state, p.valid_to, instr(coalesce(p.meta_json,''),'supersededBy') sup from soul_persona p where p.team_id=? and p.user_id=? and p.agent_id=? and p.item_id in (select item_id from soul_ledger where team_id=? and user_id=? and agent_id=? and action='invalidate' and at>'2026-11-20')",T,U,A,T,U,A);
console.log(JSON.stringify(out,null,1));
