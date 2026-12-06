
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q=(s,...a)=>db.prepare(s).all(...a);
console.log("PERSONA_TOTAL", JSON.stringify(q("SELECT COUNT(*) n FROM soul_persona")));
console.log("PERSONA_VALIDTO", JSON.stringify(q("SELECT valid_to IS NOT NULL AS has, COUNT(*) c FROM soul_persona GROUP BY has")));
console.log("REL", JSON.stringify(q("SELECT status, tense, valid_to IS NULL AS open, COUNT(*) c FROM soul_person_relation GROUP BY status,tense,open")));
console.log("ARCHIVE_REASONS", JSON.stringify(q("SELECT reason, COUNT(*) c FROM l1_archive GROUP BY reason ORDER BY c DESC LIMIT 10")));
console.log("ARCHIVE_RANGE", JSON.stringify(q("SELECT MIN(archived_at) a, MAX(archived_at) b FROM l1_archive")));
console.log("L1_ARCH_CHECK", JSON.stringify(q("SELECT COUNT(*) c FROM l1_records WHERE record_id IN (SELECT record_id FROM l1_archive)")));
console.log("EVENTS", JSON.stringify(q("SELECT COUNT(*) c FROM soul_events")));
console.log("LEDGER_INVALIDATE", JSON.stringify(q("SELECT COUNT(*) c FROM soul_ledger WHERE action='invalidate'")));
