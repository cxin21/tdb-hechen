
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s, ...p) => db.prepare(s).all(...p);
const p = (t, v) => console.log('\n### ' + t + '\n' + JSON.stringify(v, null, 1));
p('episode dup groups detail', q(`
  SELECT title, day, COUNT(*) c, GROUP_CONCAT(episode_id, ' , ') ids
  FROM soul_episodes GROUP BY title, day HAVING c>1 ORDER BY c DESC LIMIT 25`));
p('episode same object+day dup', q(`
  SELECT COUNT(*) dup_groups, SUM(c)-COUNT(*) extra FROM
  (SELECT object, day, COUNT(*) c FROM soul_episodes WHERE object<>'' GROUP BY 1,2 HAVING c>1)`));
p('episode title+object+kind+day', q(`
  SELECT COUNT(*) dup_groups, SUM(c)-COUNT(*) extra FROM
  (SELECT title, object, kind, day, COUNT(*) c FROM soul_episodes GROUP BY 1,2,3,4 HAVING c>1)`));
p('l1_links / core_memory', q("SELECT 'l1_links' t, COUNT(*) c FROM l1_links UNION ALL SELECT 'core_memory', COUNT(*) FROM core_memory UNION ALL SELECT 'l0_conversations', COUNT(*) FROM l0_conversations"));
p('core_memory cols', q('PRAGMA table_info(core_memory)').map(c=>c.name));
