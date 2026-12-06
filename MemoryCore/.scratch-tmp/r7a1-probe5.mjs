
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
const DB = "D:/TDB/data/vectors.db";
const db = new DatabaseSync(DB, { readOnly: true });
const out = {};

// ---- 1. snapshot version/hash/text consistency per tenant
const snaps = db.prepare("SELECT id, team_id, user_id, agent_id, ts, content_hash, version, parent_hash, payload_json FROM soul_snapshots ORDER BY team_id, user_id, agent_id, id").all();
const byTenant = new Map();
for (const s of snaps) {
  const k = s.team_id + "|" + s.user_id + "|" + s.agent_id;
  if (!byTenant.has(k)) byTenant.set(k, []);
  byTenant.get(k).push(s);
}
const snapStats = [];
for (const [k, rows] of byTenant) {
  let sameVersionDiffHash = [], versionJumpNoHashChange = [], badPayload = [], hashMismatchText = 0;
  const crypto = await import("node:crypto");
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    let p = null;
    try { p = JSON.parse(r.payload_json); } catch { badPayload.push({ id: r.id, version: r.version, why: "payload_unparseable" }); continue; }
    if (p.kind !== "persona-card") { badPayload.push({ id: r.id, version: r.version, why: "kind=" + p.kind }); continue; }
    if (typeof p.text !== "string" || typeof p.hash !== "string") { badPayload.push({ id: r.id, version: r.version, why: "missing text/hash" }); continue; }
    const sha = crypto.createHash("sha256").update(p.text, "utf8").digest("hex");
    if (sha !== p.hash) hashMismatchText++;
    if (p.version !== r.version) badPayload.push({ id: r.id, version: r.version, payloadVersion: p.version, why: "payload.version != row.version" });
    if (r.content_hash !== p.hash) badPayload.push({ id: r.id, version: r.version, why: "row.content_hash != payload.hash" });
    if (i > 0) {
      const prev = rows[i - 1];
      if (r.version === prev.version && r.content_hash !== prev.content_hash) sameVersionDiffHash.push({ prevId: prev.id, id: r.id, version: r.version });
      if (r.version > prev.version && r.content_hash === prev.content_hash) versionJumpNoHashChange.push({ prevId: prev.id, id: r.id, fromV: prev.version, toV: r.version });
      if (r.version < prev.version) badPayload.push({ id: r.id, version: r.version, why: "version went backwards from " + prev.version });
    }
  }
  snapStats.push({ tenant: k, rows: rows.length, firstV: rows[0]?.version, lastV: rows[rows.length-1]?.version,
    sameVersionDiffHash: sameVersionDiffHash.slice(0,5), sameVersionDiffHashCount: sameVersionDiffHash.length,
    versionJumpNoHashChange: versionJumpNoHashChange.slice(0,5), versionJumpNoHashChangeCount: versionJumpNoHashChange.length,
    badPayload: badPayload.slice(0,5), badPayloadCount: badPayload.length, hashMismatchText });
}
out.snapshotStats = snapStats;

// ---- 2. latest snapshots for main tenant
const mainRows = (byTenant.get("team-2k12lgb650|usr-2m7b1144d9|agt-2m7buribzz") ?? []);
out.mainTenantSnapshotTail = mainRows.slice(-8).map(r => {
  let p = null; try { p = JSON.parse(r.payload_json); } catch {}
  return { id: r.id, ts: r.ts, version: r.version, rowHash: String(r.content_hash).slice(0,16),
    payloadHash: p ? String(p.hash).slice(0,16) : null, textChars: p?.text?.length ?? null, chars: p?.chars ?? null,
    textHead: p?.text ? p.text.slice(0, 60) : null };
});

// ---- 3. card text lines -> soul_persona rows
const card = JSON.parse(fs.readFileSync("D:/TDB/td-agemem/.scratch/soul-fulltest/adversarial-r7/_card.json", "utf8")).data;
const persona = db.prepare("SELECT item_id, layer, state, text, valid_to, updated_at, last_evidence_at, evidence_json, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?").all("team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz");
out.personaRowCount = persona.length;
const norm = s => String(s ?? "").replace(/\s+/gu, " ").trim();
const byText = new Map();
for (const p of persona) {
  const t = norm(p.text);
  if (!byText.has(t)) byText.set(t, []);
  byText.get(t).push(p);
}
// split card text into lines, test each meaningful line
const lines = card.text.split("\n").map(s=>s.trim()).filter(s => s.length >= 10 && !s.startsWith("·") && !s.startsWith("[读法]") && !s.startsWith("<!--"));
const lineMap = lines.map(l => {
  const hits = byText.get(norm(l)) ?? [];
  return { line: l.slice(0, 50), chars: l.length, exact: hits.length, states: hits.map(h=>h.state), layer: hits[0]?.layer ?? null, itemId: hits[0]?.item_id ?? null, validTo: hits[0]?.valid_to ?? null };
});
out.cardLineMapping = { totalLines: lines.length, exactMatched: lineMap.filter(x=>x.exact>0).length, unmatched: lineMap.filter(x=>x.exact===0) };
out.cardLineDetail = lineMap;

db.close();
fs.writeFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/r7a1-probe5.out.json", JSON.stringify(out, null, 1));
console.log("done", Object.keys(out));
