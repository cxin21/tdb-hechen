
import { DatabaseSync } from 'node:sqlite';
const P = 'D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db';
const db = new DatabaseSync(P, { readOnly: true });
const q = (s, ...p) => db.prepare(s).all(...p);
const one = (s, ...p) => db.prepare(s).get(...p);

const acts = ['update','degrade','revive','invalidate','rollback','drift','consolidate'];
const ph = acts.map(() => '?').join(',');
const t = one('select team_id, user_id, agent_id from soul_trait_state limit 1');
console.log('tenant', JSON.stringify(t));

// E5 own recompute: mutations with both hashes + admits
const mut = one(`select count(*) c from soul_ledger where action in (${ph})`, ...acts).c;
const mutBoth = one(`select count(*) c from soul_ledger where action in (${ph}) and coalesce(before_hash,'')<>'' and coalesce(after_hash,'')<>''`, ...acts).c;
const admits = one("select count(*) c from soul_ledger where action='admit'").c;
const admitsAfter = one("select count(*) c from soul_ledger where action='admit' and coalesce(after_hash,'')<>''").c;
const allLedger = one('select count(*) c from soul_ledger').c;
console.log('E5: mutations', mut, 'both-hash', mutBoth, '| admits', admits, 'with after_hash', admitsAfter, '| all', allLedger, '| spec 230?', mut + admits === 230);

// B1 own recompute: emotion:* gate codes each >=1
const emo = q("select code, count from soul_gate_stats where code like 'emotion:%' order by code");
console.log('B1 emotion codes', JSON.stringify(emo));

// B2 own recompute: object_person non-empty >=12, repeated object >=2
const b2 = one("select count(*) c from soul_emotions where coalesce(object_person,'')<>''");
const b2rep = q("select object_person, count(*) c from soul_emotions where coalesce(object_person,'')<>'' group by object_person having c>=2");
console.log('B2 rows-with-object', b2.c, 'objects-with-repeat', b2rep.length, JSON.stringify(b2rep.slice(0,6)));

// B12 own recompute
const rels = q('select id, pred, obj, status, valid_to from soul_person_relation');
console.log('B12 rels', rels.length, JSON.stringify(rels));

// B8 own recompute (correct array math)
const AXES = ['warmth','agency','rigor','openness','stability','boundary'];
const tr = one('select axis_json, seed_state_json from soul_trait_state limit 1');
const ax = JSON.parse(tr.axis_json), sd = JSON.parse(tr.seed_state_json);
const deltas = AXES.map((k,i) => [k, +(ax[i]-sd[i]).toFixed(4)]);
console.log('B8 axis', JSON.stringify(ax), 'seed', JSON.stringify(sd));
console.log('B8 deltas', JSON.stringify(deltas), 'moved>0.05', deltas.filter(([,d]) => Math.abs(d)>0.05).length, 'sumAbs', +(ax.reduce((a,b)=>a+Math.abs(b),0)).toFixed(4));
const drift = one("select count(*) c, sum(case when labels_json like '%trait_protocol%' then 1 else 0 end) wp from soul_ledger where action='drift'");
console.log('B8 drift rows', drift.c, 'with protocol label', drift.wp);
db.close();
