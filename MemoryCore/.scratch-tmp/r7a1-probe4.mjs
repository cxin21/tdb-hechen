
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ ERR: String(e.message) }]; } };
const out = {};
out.churnByDayItem = q(`SELECT substr(at,1,10) d, action, COUNT(*) n FROM soul_ledger
  WHERE item_id IN ('relationship:hx-fccffbc40095','relationship:hx-af5c6f6cc322','relationship:hx-98b92236ff97')
  GROUP BY d, action ORDER BY d`);
out.churnSample = q(`SELECT at, action, item_id, trigger, substr(reason,1,100) reason, gates_json, substr(before_json,1,120) bj, substr(after_json,1,120) aj
  FROM soul_ledger WHERE item_id='relationship:hx-fccffbc40095' AND at>='2026-11-18T20' ORDER BY at LIMIT 20`);
out.invWhere = q(`SELECT at, item_id, layer, trigger, substr(reason,1,110) reason, gates_json FROM soul_ledger WHERE action='invalidate' AND at>='2026-11-19' ORDER BY at DESC LIMIT 20`);
out.admitWhere = q(`SELECT at, item_id, layer, trigger, substr(reason,1,110) reason, gates_json FROM soul_ledger WHERE action='admit' AND at>='2026-11-20' ORDER BY at DESC LIMIT 40`);
out.updWhere = q(`SELECT at, item_id, layer, trigger, substr(reason,1,110) reason, gates_json FROM soul_ledger WHERE action='update' AND at>='2026-11-20' ORDER BY at DESC LIMIT 30`);
console.log(JSON.stringify(out, null, 1));
