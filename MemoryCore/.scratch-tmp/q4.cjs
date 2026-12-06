
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{err:String(e.message)}]}};
const A='agt-2m7buribzz';
const rows = q("select id,version,payload_json from soul_snapshots where agent_id=? and id in (5198,5197,5196,5195) order by id desc", A);
const out={total_gate: q("select sum(count) s, count(*) rows, count(distinct day) days from soul_gate_stats where agent_id=?", A)};
out.states = q("select state, count(*) n, sum(case when valid_to is not null and valid_to<>'' then 1 else 0 end) has_validto from soul_persona where agent_id=? group by state", A);
out.boundary = q("select layer, substr(text,1,120) t, state, weight, valid_to, superseded_by, evidence_json is null as noev from soul_persona where agent_id=? and layer in ('boundary','values','narrative') order by layer, state", A);
const a=JSON.parse(rows[0].payload_json), b=JSON.parse(rows[1].payload_json);
const ta=(a.text||'').split('\n'), tb=(b.text||'').split('\n');
let diff=[];
for(let i=0;i<Math.max(ta.length,tb.length);i++) if(ta[i]!==tb[i]) diff.push({i, cur:ta[i], prev:tb[i]});
out.diff_count=diff.length; out.diff=diff.slice(0,25);
out.meta={curVersion:a.version,curHash:a.hash,prevVersion:b.version,prevHash:b.hash,curActs:a.acts,prevActs:b.acts};
console.log(JSON.stringify(out,null,1));

