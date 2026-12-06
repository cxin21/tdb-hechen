import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const tot = db.prepare("select count(*) c, min(ts) a, max(ts) b from soul_snapshots").all()[0];
console.log("soul_snapshots total", JSON.stringify(tot));
const byTenant = db.prepare("select team_id,user_id,agent_id,count(*) c,max(ts) mx,max(version) v from soul_snapshots group by 1,2,3 order by c desc limit 5").all();
console.log("byTenant", JSON.stringify(byTenant));

// 该租户最近快照 payload 结构
const row = db.prepare("select id,ts,version,content_hash,payload_json,slots_json from soul_snapshots where team_id='team-2k12lgb650' order by id desc limit 1").all()[0];
if (row) {
  const p = JSON.parse(row.payload_json);
  console.log("latest snapshot", row.id, row.ts, "v" + row.version, "hash", String(row.content_hash).slice(0, 12));
  console.log("payload keys", JSON.stringify(Object.keys(p)));
  for (const k of ["text", "identity", "anchor"]) {
    const v = p[k];
    if (typeof v === "string") console.log("payload." + k, "len=" + [...v].length, JSON.stringify(v.slice(0, 120)));
  }
  console.log("payload.chars", p.chars, "sections", JSON.stringify(p.sections ? Object.keys(p.sections) : null));
  console.log("slots keys", JSON.stringify(Object.keys(JSON.parse(row.slots_json || "{}"))));
}

// section-read 行
const LOG = "D:/TDB/data/logs/persona-injection.jsonl";
const lines = readFileSync(LOG, "utf8").trim().split("\n");
const sr = [];
for (const l of lines) {
  let o; try { o = JSON.parse(l); } catch { continue; }
  if ((o.event ?? o.ev ?? o.type) === "section-read") sr.push(o);
}
console.log("section-read rows", sr.length, "sample keys", JSON.stringify(Object.keys(sr[sr.length - 1] ?? {})));
const withId = sr.filter((o) => o.identity);
console.log("with identity", withId.length, "distinct identity", new Set(withId.map((o) => o.identity)).size);
// 按 section 汇总 chars
const agg = {};
for (const o of withId) {
  const k = (o.tenant ?? o.identity) + "|" + o.section;
  agg[k] ??= { n: 0, chars: new Set(), hash: new Set(), sess: new Set() };
  agg[k].n++; agg[k].chars.add(o.chars); agg[k].hash.add(String(o.hash ?? o.sha ?? "").slice(0, 8)); agg[k].sess.add(o.session ?? o.sessionKey);
}
for (const [k, v] of Object.entries(agg)) console.log("AGG", k, "n=" + v.n, "chars=" + JSON.stringify([...v.chars]), "hashes=" + JSON.stringify([...v.hash]), "sessions=" + v.sess.size);
