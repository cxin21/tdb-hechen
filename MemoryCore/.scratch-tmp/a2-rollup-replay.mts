import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const rows=db.prepare("SELECT record_id,valence,arousal,occurred_at,created_time FROM l1_records WHERE team_id='team-2k12lgb650' AND user_id='usr-2m7b1144d9' AND agent_id='agt-2m7buribzz' AND valence IS NOT NULL AND created_time BETWEEN '2026-11-20T04:50:00' AND '2026-11-20T04:52:30' ORDER BY occurred_at").all();
console.log('batch', JSON.stringify(rows,null,1));
const last=rows[rows.length-1];
console.log('last_valence', last && last.valence, 'occurred', last && last.occurred_at);
const nowMs=Date.parse('2026-11-20T04:51:11.979Z');
const dtH=last? (nowMs-Date.parse(last.occurred_at))/3600000 : NaN;
console.log('dt_hours_from_last_record', dtH.toFixed(4), 'expected_valence', last? (last.valence*Math.pow(0.5, dtH/48)).toFixed(6):'n/a');