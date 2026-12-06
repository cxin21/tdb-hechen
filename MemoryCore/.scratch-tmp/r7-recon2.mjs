import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const LOGS = ["D:/TDB/data/logs/persona-injection.jsonl"];
const rows = [];
for (const f of LOGS) {
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.event === "section-read") rows.push(o);
  }
}
const withId = rows.filter((r) => r.identity);
console.log("section-read total", rows.length, "with identity", withId.length);

// 每个 (identity=tenant/usr/agt, version) -> snapshot payload 段长
const cache = new Map();
function snapLen(tenant, version, section) {
  const key = tenant + "|" + version;
  if (!cache.has(key)) {
    const [t, u, a] = tenant.split("/");
    const r = db.prepare("select payload_json, slots_json from soul_snapshots where team_id=? and user_id=? and agent_id=? and version=? order by id desc limit 1").all(t, u, a, version)[0];
    cache.set(key, r ?? null);
  }
  const r = cache.get(key);
  if (!r) return null;
  const p = JSON.parse(r.payload_json);
  const node = p[section];
  const txt = typeof node === "string" ? node : node?.text;
  if (typeof txt !== "string") return { missing: true, keys: Object.keys(p) };
  return { len: [...txt].length, raw: txt };
}

let cmp = 0, eq = 0, neq = 0, noSnap = 0, missingSec = 0;
const detail = [];
for (const r of withId) {
  const v = r.version ?? 0;
  const got = snapLen(r.identity, v, r.section);
  if (!got) { noSnap++; continue; }
  if (got.missing) { missingSec++; continue; }
  cmp++;
  const ok = got.len === r.chars;
  if (ok) eq++; else neq++;
  if (detail.length < 14) detail.push({ v, section: r.section, logChars: r.chars, snapChars: got.len, ok, sess: String(r.sessionId).slice(0, 20) });
}
console.log("COMPARED", cmp, "EQUAL", eq, "NOT_EQUAL", neq, "NO_SNAPSHOT_FOR_VERSION", noSnap, "SECTION_MISSING", missingSec);
for (const d of detail) console.log("  ", JSON.stringify(d));

// 该租户 version 覆盖情况
const [t, u, a] = "team-2k12lgb650/usr-2m7b1144d9/agt-2m7buribzz".split("/");
const vers = db.prepare("select version, ts, length(payload_json) pl from soul_snapshots where team_id=? and user_id=? and agent_id=? order by id desc limit 6").all(t, u, a);
console.log("recent snapshot versions", JSON.stringify(vers));
const logVers = [...new Set(withId.map((r) => r.version))];
console.log("section-read versions", JSON.stringify(logVers));
