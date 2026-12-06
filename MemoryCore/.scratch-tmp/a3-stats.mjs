
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s, ...p) => db.prepare(s).all(...p);
const q1 = (s, ...p) => db.prepare(s).get(...p);
const p = (t, v) => console.log('\n### ' + t + '\n' + (typeof v === 'string' ? v : JSON.stringify(v, null, 1)));

// 1. l1_records exact-content duplicate groups
p('L1 exact content dup groups', q(`
  SELECT COUNT(*) AS dup_groups, SUM(c)-COUNT(*) AS extra_rows, MAX(c) AS max_copies
  FROM (SELECT content, COUNT(*) c FROM l1_records GROUP BY content HAVING c>1)`));
p('L1 top duplicated contents', q(`
  SELECT COUNT(*) c, substr(content,1,90) AS sample
  FROM l1_records GROUP BY content HAVING c>1 ORDER BY c DESC LIMIT 8`));

// 1b. scope-aware dup (team+user+agent+type+content)
p('L1 scope-aware dup', q(`
  SELECT COUNT(*) AS dup_groups, SUM(c)-COUNT(*) AS extra_rows, MAX(c) AS max_copies
  FROM (SELECT content, type, IFNULL(team_id,''), IFNULL(user_id,''), IFNULL(agent_id,''), COUNT(*) c
        FROM l1_records GROUP BY 1,2,3,4,5 HAVING c>1)`));

// 2. l1_archive
p('L1_archive exact data dup', q(`
  SELECT COUNT(*) AS dup_groups, SUM(c)-COUNT(*) AS extra_rows, MAX(c) AS max_copies
  FROM (SELECT data, COUNT(*) c FROM l1_archive GROUP BY data HAVING c>1)`));
p('L1_archive reason dist', q(`SELECT IFNULL(reason,'(null)') r, COUNT(*) c FROM l1_archive GROUP BY 1 ORDER BY c DESC LIMIT 10`));
p('L1_archive total vs distinct record_id', q(`SELECT COUNT(*) total, COUNT(DISTINCT record_id) distinct_rid FROM l1_archive`));
p('l1 live+archived overlap', q(`SELECT COUNT(*) overlap FROM l1_records r JOIN l1_archive a ON r.record_id=a.record_id`));

// 3. soul_ledger action ratio
p('soul_ledger action dist', q(`SELECT action, COUNT(*) c, ROUND(100.0*COUNT(*)/(SELECT COUNT(*) FROM soul_ledger),2) pct FROM soul_ledger GROUP BY action ORDER BY c DESC LIMIT 15`));
p('soul_ledger trigger dist', q(`SELECT trigger, COUNT(*) c FROM soul_ledger GROUP BY trigger ORDER BY c DESC LIMIT 15`));
p('soul_ledger layer dist', q(`SELECT IFNULL(layer,'(null)') layer, COUNT(*) c FROM soul_ledger GROUP BY 1 ORDER BY c DESC LIMIT 12`));
p('soul_ledger consolidate vs update', q(`SELECT SUM(action='consolidate') consolidate, SUM(action='update') upd, SUM(action='add') adds, SUM(action='append') appends, SUM(action='replace') repl FROM soul_ledger`));

// 4. relation valid_from/valid_to
p('relation valid_from/valid_to null', q(`
  SELECT COUNT(*) total,
    SUM(valid_from IS NULL OR valid_from='') AS vf_null,
    SUM(valid_to IS NULL OR valid_to='') AS vt_null,
    SUM(status IS NULL OR status='') AS status_null
  FROM soul_person_relation`));
p('relation rows', q(`SELECT rel_id, pred, obj_key, valid_from, valid_to, status, tense, IFNULL(ended_by_event_id,'') ended_by, IFNULL(event_id,'') ev FROM soul_person_relation`));

// 5. soul_person profile_at
p('soul_person profile_at', q(`SELECT person_key, display_name, created_at, updated_at, IFNULL(profile_at,'(null)') profile_at, IFNULL(profile_record_id,'(null)') profile_record_id, merged_into FROM soul_person ORDER BY profile_at DESC LIMIT 30`));
p('soul_person profile_at null count', q(`SELECT COUNT(*) total, SUM(profile_at IS NULL) pa_null, SUM(profile_record_id IS NULL OR profile_record_id='') prid_null FROM soul_person`));

// 6. soul_episodes
p('episodes kinds', q(`SELECT kind, COUNT(*) c FROM soul_episodes GROUP BY kind ORDER BY c DESC`));
p('episodes double-extract? same title+day dup', q(`
  SELECT COUNT(*) dup_groups, SUM(c)-COUNT(*) extra FROM
  (SELECT title, day, COUNT(*) c FROM soul_episodes GROUP BY title, day HAVING c>1)`));
