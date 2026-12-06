import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const q = (s,...a)=>db.prepare(s).all(...a);
const out = {};
// (a) ledger activity after the mass freeze (14:36:10.897Z)
out.after = q(`SELECT at, layer, item_id, action, substr(reason,1,60) r FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND at > '2026-11-20T14:36:11' ORDER BY at`, ...T);
// (b) integrity combos
out.combos = q(`SELECT layer, state,
  SUM(CASE WHEN valid_to IS NOT NULL AND trim(valid_to)<>'' THEN 1 ELSE 0 END) vt,
  SUM(CASE WHEN merged_into IS NOT NULL AND trim(merged_into)<>'' THEN 1 ELSE 0 END) mi,
  COUNT(*) n FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY layer,state ORDER BY layer,state`, ...T);
out.badMerged = q(`SELECT item_id, layer, state, merged_into FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?
  AND ((state='merged' AND (merged_into IS NULL OR trim(merged_into)='')) OR (state<>'merged' AND merged_into IS NOT NULL AND trim(merged_into)<>''))`, ...T);
// (c) the 15 frozen relationship items: were they rendered before? sample current state
out.frozenRel = q(`SELECT item_id, state, valid_to, superseded, weight FROM (
  SELECT item_id, state, valid_to, json_extract(meta_json,'$.supersededBy') superseded, weight FROM soul_persona
  WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship' AND state='frozen')`, ...T);
// (d) relationship rows currently renderable (active/degraded, no validTo)
out.relRenderable = q(`SELECT item_id, state, weight, substr(text,1,70) t, last_evidence_at FROM soul_persona
  WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship' AND state IN ('active','degraded')
  AND (valid_to IS NULL OR trim(valid_to)='') ORDER BY weight DESC`, ...T);
// (e) self layer current rows
out.selfRows = q(`SELECT item_id, state, weight, valid_to, substr(text,1,50) t, last_evidence_at FROM soul_persona
  WHERE team_id=? AND user_id=? AND agent_id=? AND layer='self' ORDER BY state, item_id`, ...T);
// (f) latest ticks
out.lastLedger = q(`SELECT at, action, layer, substr(reason,1,70) r FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 12`, ...T);
console.log(JSON.stringify(out, null, 1));
db.close();
