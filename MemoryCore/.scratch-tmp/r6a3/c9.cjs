const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
function norm(s){return String(s||'').toLowerCase().replace(/[\s\u3000]+/g,'').replace(/[，,。.！!？?；;：:"'“”‘’（）()【】\[\]]/g,'');}
function bg(s){const out=new Set();for(let i=0;i<s.length-1;i++)out.add(s.slice(i,i+2));if(s.length===1)out.add(s);return out;}
function jac(a,b){if(a.size===0&&b.size===0)return 1;let i=0;for(const x of a)if(b.has(x))i++;return i/(a.size+b.size-i);}
const rows=d.prepare("select item_id, layer, state, text, weight, valid_to from soul_persona where team_id=? and user_id=? and agent_id=? and state in ('active','degraded')").all(T,U,A);
const byLayer={};
for(const r of rows){(byLayer[r.layer]=byLayer[r.layer]||[]).push(r);}
const report=[];
for(const [layer,list] of Object.entries(byLayer)){
  const sets=list.map(r=>bg(norm(r.text)));
  let max=0,pair=null;
  for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
    const s=jac(sets[i],sets[j]);
    if(s>max){max=s;pair=[list[i].item_id,list[j].item_id];}
  }
  report.push({layer, n:list.length, maxSim:Number(max.toFixed(4)), pair});
}
console.log(JSON.stringify(report,null,1));
// 全库跨层最大值（同层才算）
console.log('---active/degraded 行数', rows.length);
