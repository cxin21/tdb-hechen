import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const T = { team: 'team-2k12lgb650', user: 'usr-2m7b1144d9', agent: 'agt-2m7buribzz' };
const q = (sql, ...p) => db.prepare(sql).all(...p);

const out = {};
// 1) overall action distribution (all rows, this tenant)
out.actions = q('SELECT action, COUNT(*) n FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY action ORDER BY n DESC', T.team, T.user, T.agent);
// 2) per-layer action distribution
out.byLayer = q('SELECT layer, action, COUNT(*) n FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY layer, action ORDER BY layer, n DESC', T.team, T.user, T.agent);
// 3) target item ledger
const ID = 'self:hx-da9fadc40f97';
out.item = q('SELECT at, action, substr(reason,1,70) r, gates_json, length(evidence_json) evlen FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? ORDER BY at', T.team, T.user, T.agent, ID);
// 4) admits after latest invalidate for any item (post-fix leakage)
out.admitAfterInvalidate = q("SELECT item_id, MAX(CASE WHEN action='invalidate' THEN at END) lastInv, MAX(CASE WHEN action='admit' THEN at END) lastAdmit, SUM(CASE WHEN action='admit' THEN 1 ELSE 0 END) admits, SUM(CASE WHEN action='invalidate' THEN 1 ELSE 0 END) invs FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY item_id HAVING lastAdmit > lastInv AND lastInv IS NOT NULL ORDER BY admits DESC LIMIT 12", T.team, T.user, T.agent);
// 5) distinct evidence_json per admitted item (same old evidence re-admit?)
out.evidenceDiversity = q("SELECT item_id, COUNT(*) admits, COUNT(DISTINCT evidence_json) distinctEv, MIN(at) f, MAX(at) l FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='admit' GROUP BY item_id HAVING admits > 5 ORDER BY admits DESC LIMIT 10", T.team, T.user, T.agent);
// 6) drift ledger reason suffix vs current state
out.driftReasons = q("SELECT CASE WHEN reason LIKE '%→ freeze%' THEN 'freeze' WHEN reason LIKE '%→ degrade%' THEN 'degrade' WHEN reason LIKE '%→ ok%' THEN 'ok' ELSE 'other' END k, COUNT(*) n FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='drift' GROUP BY k", T.team, T.user, T.agent);
// 7) persona state distribution + valid_to
out.persona = q(`SELECT layer, state, COUNT(*) n, SUM(CASE WHEN valid_to IS NOT NULL AND valid_to <> '' THEN 1 ELSE 0 END) withValidTo FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY layer, state ORDER BY layer, n DESC`, T.team, T.user, T.agent);
// 8) revive actions
out.revives = q("SELECT at, item_id, substr(reason,1,60) r FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='revive' ORDER BY at DESC LIMIT 10", T.team, T.user, T.agent);
out.freezes = q("SELECT at, item_id, layer, substr(reason,1,60) r FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='freeze' ORDER BY at DESC LIMIT 12", T.team, T.user, T.agent);
console.log(JSON.stringify(out, null, 1));
db.close();