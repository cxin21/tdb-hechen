
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const out = {};
const norm = s => String(s ?? "").replace(/\s+/gu, " ").trim();

// ---- A. consecutive snapshots: version jump with IDENTICAL text
const rows = db.prepare("SELECT id, team_id, user_id, agent_id, ts, content_hash, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all("team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz");
const sameTextNewVersion = [];
const oscPairs = new Map();
let prev = null;
for (const r of rows) {
  let p = null; try { p = JSON.parse(r.payload_json); } catch { continue; }
  if (p.kind !== "persona-card" || typeof p.text !== "string") continue;
  if (prev) {
    if (prev.text === p.text && r.version !== prev.version) sameTextNewVersion.push({ prevId: prev.id, id: r.id, fromV: prev.version, toV: r.version, ts: r.ts });
    if (prev.text !== p.text) {
      // find how many chars differ roughly
      const key = prev.text.slice(0,40) + "||" + p.text.slice(0,40);
      if (!oscPairs.has(key)) oscPairs.set(key, { a: prev.id, b: r.id, av: prev.version, bv: r.version, count: 1 });
      else oscPairs.get(key).count++;
    }
  }
  prev = { id: r.id, text: p.text, version: r.version, ts: r.ts };
}
out.sameTextNewVersionCount = sameTextNewVersion.length;
out.sameTextNewVersion = sameTextNewVersion.slice(0, 10);

// ---- B. oscillation: text A -> B -> A
const seq = rows.map(r => { try { const p = JSON.parse(r.payload_json); return p.kind === "persona-card" ? { id: r.id, v: r.version, t: p.text, ts: r.ts } : null; } catch { return null; } }).filter(Boolean);
const flips = [];
for (let i = 2; i < seq.length; i++) {
  if (seq[i].t === seq[i-2].t && seq[i].t !== seq[i-1].t) flips.push({ v: seq[i].v, ts: seq[i].ts, pattern: "A->B->A" });
}
out.flipBackCount = flips.length;
out.flipBack = flips.slice(0, 8);

// ---- C. diff between two flip-back snapshots (find first changed line)
function lineDiff(a, b) {
  const la = a.split("\n"), lb = b.split("\n");
  const d = [];
  const max = Math.max(la.length, lb.length);
  for (let i = 0; i < max; i++) if (la[i] !== lb[i]) d.push({ i, a: (la[i]??"<none>").slice(0,120), b: (lb[i]??"<none>").slice(0,120) });
  return d;
}
if (flips.length > 0) {
  const f = flips[flips.length-1];
  const idx = seq.findIndex(s => s.v === f.v);
  out.lastFlipDiff = lineDiff(seq[idx-2].t, seq[idx].t).slice(0,6);
  out.lastFlipDiffBetweenB = lineDiff(seq[idx-1].t, seq[idx].t).slice(0,6);
}

// ---- D. badPayload raw detail for agt-bbr29z58s2
const bad = db.prepare("SELECT id, version, ts, payload_json, content_hash FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all("team-2k12lgb650","usr-2m7b1144d9","agt-bbr29z58s2");
out.badDetail = bad.filter(r => { try { JSON.parse(r.payload_json); return false; } catch { return true; } }).slice(0,3).map(r => ({
  id: r.id, version: r.version, ts: r.ts, len: r.payload_json.length, hash: String(r.content_hash).slice(0,16),
  head: String(r.payload_json).slice(0, 200), tail: String(r.payload_json).slice(-200),
  err: (()=>{ try { JSON.parse(r.payload_json); return null; } catch(e) { return String(e.message).slice(0,200); } })()
}));

// ---- E. card line -> persona prefix mapping
const card = JSON.parse(fs.readFileSync("D:/TDB/td-agemem/.scratch/soul-fulltest/adversarial-r7/_card.json","utf8")).data;
const cardNorm = norm(card.text);
const persona = db.prepare("SELECT item_id, layer, state, text, valid_to, last_evidence_at, updated_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?").all("team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz");
out.personaByLayerState = {};
for (const p of persona) { const k = p.layer + "/" + p.state; out.personaByLayerState[k] = (out.personaByLayerState[k] ?? 0) + 1; }
const mapped = persona.map(p => ({ itemId: p.item_id, layer: p.layer, state: p.state, validTo: p.valid_to,
  inCard: cardNorm.includes(norm(p.text).slice(0, 24)) }));
out.personaInCard = { total: mapped.length, inCard: mapped.filter(m=>m.inCard).length,
  byLayer: mapped.reduce((a,m)=>{ a[m.layer] = a[m.layer] ?? {in:0,out:0}; m.inCard ? a[m.layer].in++ : a[m.layer].out++; return a; }, {}) };
out.personaNotInCardExamples = mapped.filter(m=>!m.inCard).slice(0,12).map(m=>({ id:m.itemId, layer:m.layer, state:m.state, validTo: m.validTo }));
// validTo rows that DID get into card (would be a read-side filter leak)
out.validToInCard = mapped.filter(m=>m.inCard && typeof m.validTo === "string" && m.validTo.trim() !== "");
db.close();
fs.writeFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/r7a1-probe6.out.json", JSON.stringify(out, null, 1));
console.log("ok");
