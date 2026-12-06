
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>db.prepare(s).all(...p); const p=(t,v)=>console.log('\n### '+t+'\n'+JSON.stringify(v));
p('gates含consolidate/merge的行数', q("SELECT SUM(gates_json LIKE '%consolidate%') cons, SUM(gates_json LIKE '%merge%') mrg, SUM(gates_json LIKE '%redline%') rl, SUM(gates_json LIKE '%dedup%') dd FROM soul_ledger"));
p('consolidate行的action分布', q("SELECT action, COUNT(*) c FROM soul_ledger WHERE gates_json LIKE '%consolidate%' GROUP BY action"));
p('merge行的action分布', q("SELECT action, COUNT(*) c FROM soul_ledger WHERE gates_json LIKE '%merge%' GROUP BY action"));
p('invalidate行样例reason', q("SELECT reason, COUNT(*) c FROM soul_ledger WHERE action='invalidate' GROUP BY reason ORDER BY c DESC LIMIT 6"));
p('invalidate时间跨度', q("SELECT MIN(at) min_at, MAX(at) max_at, COUNT(*) c FROM soul_ledger WHERE action='invalidate'"));
p('最近7天ledger action', q("SELECT action, COUNT(*) c FROM soul_ledger WHERE at >= '2026-11-13' GROUP BY action ORDER BY c DESC"));
p('soul_person_relation 有profiles的', q("SELECT COUNT(*) FROM soul_person_relation WHERE valid_from IS NULL OR valid_from=''"));
p('episode 任务 dup 内容对比', q("SELECT episode_id, substr(object,1,60) obj, substr(user_stance,1,40) us, substr(quote_json,1,60) q FROM soul_episodes WHERE title='任务' AND day='2026-11-18' ORDER BY at LIMIT 11"));
