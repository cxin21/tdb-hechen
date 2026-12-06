
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ ERR: String(e.message) }]; } };
const out = {};
out.personaState = q(`SELECT layer, state, COUNT(*) n,
  SUM(CASE WHEN valid_to IS NOT NULL AND TRIM(valid_to)<>'' THEN 1 ELSE 0 END) withValidTo,
  SUM(CASE WHEN merged_into IS NOT NULL AND TRIM(merged_into)<>'' THEN 1 ELSE 0 END) withMerged
  FROM soul_persona GROUP BY layer, state ORDER BY layer, state`);
out.personaStateCombo = q(`SELECT layer, state, (valid_to IS NOT NULL AND TRIM(valid_to)<>'') hasValidTo, (merged_into IS NOT NULL AND TRIM(merged_into)<>'') hasMerged, COUNT(*) n
  FROM soul_persona GROUP BY layer,state,hasValidTo,hasMerged ORDER BY layer,state`);
out.ledgerDay = q(`SELECT substr(at,1,10) d, action, COUNT(*) n FROM soul_ledger GROUP BY d, action ORDER BY d DESC, n DESC LIMIT 60`);
out.ledgerByTrigger = q(`SELECT trigger, action, COUNT(*) n FROM soul_ledger GROUP BY trigger, action ORDER BY n DESC LIMIT 30`);
out.ledgerSample = q(`SELECT at, action, layer, item_id, trigger, substr(reason,1,90) reason FROM soul_ledger ORDER BY at DESC LIMIT 30`);
out.ledgerRecentAdmit = q(`SELECT substr(at,1,13) h, COUNT(*) n FROM soul_ledger WHERE action='admit' AND at > '2026-11-18' GROUP BY h ORDER BY h DESC LIMIT 40`);
out.ledgerRecentInv = q(`SELECT substr(at,1,13) h, COUNT(*) n FROM soul_ledger WHERE action='invalidate' AND at > '2026-11-18' GROUP BY h ORDER BY h DESC LIMIT 40`);
console.log(JSON.stringify(out, null, 1));
