
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
const out = {};
const norm = s => String(s ?? "").replace(/\s+/gu, " ").trim();
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];

// A. latest snapshot provenance -> persona rows
const last = db.prepare("SELECT id, ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id DESC LIMIT 1").get(...T);
const p = JSON.parse(last.payload_json);
const ids = (p.provenance?.items ?? []).map(i => i.itemId);
out.latestSnapshot = { id: last.id, ts: last.ts, version: last.version, provItems: ids.length, provLayers: {}, blocks: (p.blocks ?? []).map(b => ({ id: b.id, chars: b.chars, source: b.source, ev: (b.evidenceIds ?? []).length })), warnings: p.warnings };
for (const i of p.provenance?.items ?? []) out.latestSnapshot.provLayers[i.layer] = (out.latestSnapshot.provLayers[i.layer] ?? 0) + 1;
const ph = db.prepare("SELECT item_id, layer, state, valid_to, text, weight, evidence_json, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?");
const rows = ph.all(...T);
const byId = new Map(rows.map(r => [r.item_id, r]));
const cardText = norm(p.text);
const speakerSafe = t => norm(String(t).replace(/用户/gu, "你").replace(/^[^：]{0,12}?(?=对我|说|指出|要求)/u, "对方"));
out.provJoin = (p.provenance?.items ?? []).map(i => {
  const r = byId.get(i.itemId);
  return { itemId: i.itemId, provState: i.state, layer: i.layer, dbFound: !!r, dbState: r?.state ?? null, dbValidTo: r?.valid_to ?? null,
    textInCard: r ? cardText.includes(norm(r.text).slice(0, 20)) : null, textHead: r ? String(r.text).slice(0, 40) : null };
});
out.provJoinMissing = out.provJoin.filter(x => !x.dbFound).length;
out.provJoinStateMismatch = out.provJoin.filter(x => x.dbFound && x.provState !== x.dbState).map(x => ({ id: x.itemId, prov: x.provState, db: x.dbState }));
out.provValidToNonEmpty = out.provJoin.filter(x => x.dbFound && typeof x.dbValidTo === "string" && x.dbValidTo.trim() !== "").map(x => ({ id: x.itemId, layer: x.layer, state: x.dbState, validTo: x.dbValidTo }));

// B. block line -> where does it come from? check persona vs narrative vs structured
const narr = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'soul_narrative%'").all();
out.narrativeTables = narr.map(r => r.name);
let chapters = [];
if (narr.some(r => r.name === "soul_narrative")) {
  chapters = db.prepare("SELECT * FROM soul_narrative WHERE team_id=? AND user_id=? AND agent_id=? LIMIT 20").all(...T);
}
out.chapterCount = chapters.length;
out.chapterFields = chapters[0] ? Object.keys(chapters[0]) : [];

// C. flip classification: which line toggles
const snaps = db.prepare("SELECT id, ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const seq = snaps.map(s => { try { const q = JSON.parse(s.payload_json); return q.kind === "persona-card" ? { id: s.id, v: s.version, t: q.text, ts: s.ts } : null; } catch { return null; } }).filter(Boolean);
const moodRe = /^(?:心里|现在的)?那点|比基线|我先给结论|说一声/;
let moodOnly = 0, personaOnly = 0, other = 0;
const otherSamples = [];
for (let i = 2; i < seq.length; i++) {
  if (seq[i].t !== seq[i-2].t || seq[i].t === seq[i-1].t) continue;
  const la = seq[i-2].t.split("\n"), lb = seq[i].t.split("\n");
  const diffs = [];
  const max = Math.max(la.length, lb.length);
  for (let k = 0; k < max; k++) if (la[k] !== lb[k]) diffs.push([la[k] ?? "", lb[k] ?? ""]);
  const flat = diffs.flat().filter(Boolean);
  const moodHits = flat.filter(x => /心里|基线|心境|不安|平静|沉|轻快|紧/.test(x)).length;
  if (flat.length > 0 && moodHits === flat.length) moodOnly++;
  else if (flat.length <= 6) { personaOnly++; if (otherSamples.length < 6) otherSamples.push({ v: seq[i].v, ts: seq[i].ts, diffs: diffs.slice(0,4) }); }
  else other++;
}
out.flipClass = { total: moodOnly + personaOnly + other, moodLineOnly: moodOnly, smallPersonaDiff: personaOnly, largeDiff: other, samples: otherSamples };

db.close();

// D. r41-db2.db
const r41path = "D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db";
out.r41Exists = fs.existsSync(r41path);
if (out.r41Exists) {
  const r = new DatabaseSync(r41path, { readOnly: true });
  out.r41Persona = r.prepare("SELECT layer, state, COUNT(*) n, SUM(CASE WHEN valid_to IS NOT NULL AND trim(valid_to)<>'' THEN 1 ELSE 0 END) withValidTo, SUM(CASE WHEN merged_into IS NOT NULL AND trim(merged_into)<>'' THEN 1 ELSE 0 END) withMerged FROM soul_persona GROUP BY layer, state ORDER BY layer, state").all();
  out.r41Ledger = r.prepare("SELECT action, COUNT(*) n FROM soul_ledger GROUP BY action ORDER BY n DESC").all();
  out.r41Snaps = r.prepare("SELECT COUNT(*) n, MIN(version) mn, MAX(version) mx FROM soul_snapshots").get();
  out.r41MergedRows = r.prepare("SELECT item_id, layer, state, merged_into, valid_to FROM soul_persona WHERE merged_into IS NOT NULL AND trim(merged_into)<>''").all();
  r.close();
}
fs.writeFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/r7a1-probe7.out.json", JSON.stringify(out, null, 1));
console.log("ok");
