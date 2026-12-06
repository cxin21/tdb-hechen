import { DatabaseSync } from "node:sqlite";
import { deriveAttributeKey } from "../src/core/lifecycle/consolidation/attribute-key.js";
import { groupByAttribute, poolRecordsOf } from "../src/core/lifecycle/consolidation/grouping.js";

const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT record_id, content, type, scene_name, team_id, user_id, agent_id, task_id, metadata_json, occurred_at, certainty FROM l1_records").all() as any[];
console.log("rows", rows.length);
const recs = rows.filter((r) => !(r.type === "work_fact" && r.scene_name === "consolidated"));
console.log("sources", recs.length);
let t = Date.now();
const pool = poolRecordsOf(recs as any);
console.log("pool", pool.length, "derive_ms", Date.now() - t);
t = Date.now();
const viaDb = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
// no vec0 in plain node; emulate missing vectors -> all singletons
const groups = groupByAttribute(recs as any, { enabled: true, minCount: 3, minSpanDays: 1, maxPerRun: 20 } as any, undefined, { minCos: 0.82, vectors: new Map() } as any);
console.log("groupByAttribute_ms", Date.now() - t, "groups", groups.length);
