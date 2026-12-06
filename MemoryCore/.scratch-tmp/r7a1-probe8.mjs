
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const out = {};
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const snaps = db.prepare("SELECT id, ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const seq = snaps.map(s => { try { const q = JSON.parse(s.payload_json); return q.kind === "persona-card" ? { id: s.id, v: s.version, t: q.text, ts: s.ts, now: (q.blocks ?? []).find(b=>b.id==="now")?.chars ?? null } : null; } catch { return null; } }).filter(Boolean);

function diffLines(a, b) {
  const la = a.split("\n"), lb = b.split("\n");
  const out = [];
  // simple: lines in a not in b, lines in b not in a
  const setB = new Map(); for (const x of lb) setB.set(x, (setB.get(x) ?? 0) + 1);
  const setA = new Map(); for (const x of la) setA.set(x, (setA.get(x) ?? 0) + 1);
  for (const x of la) { const c = setB.get(x) ?? 0; if (c > 0) setB.set(x, c - 1); else out.push({ removed: x }); }
  for (const x of lb) { const c = setA.get(x) ?? 0; if (c > 0) setA.set(x, c - 1); else out.push({ added: x }); }
  return out;
}

const flips = [];
for (let i = 2; i < seq.length; i++) {
  if (seq[i].t === seq[i-2].t && seq[i].t !== seq[i-1].t) flips.push({ i, v: seq[i].v, ts: seq[i].ts, a: seq[i-2], b: seq[i-1] });
}
const togglers = new Map();
for (const f of flips) {
  for (const d of diffLines(f.a.t, f.b.t)) {
    const key = (d.removed ?? d.added).slice(0, 60);
    togglers.set(key, (togglers.get(key) ?? 0) + 1);
  }
}
out.flipTotal = flips.length;
out.topTogglers = [...togglers.entries()].sort((x,y)=>y[1]-x[1]).slice(0, 12).map(([k,n])=>({ line: k, times: n }));
out.flipPerDay = {};
for (const f of flips) { const d = f.ts.slice(0,10); out.flipPerDay[d] = (out.flipPerDay[d] ?? 0) + 1; }
out.flipsLast5 = flips.slice(-5).map(f => ({ v: f.v, ts: f.ts, diff: diffLines(f.a.t, f.b.t).slice(0,6) }));

// does the toggled thing correlate with 'now' block chars?
out.nowCharsSeries = seq.slice(-40).map(s => ({ v: s.v, ts: s.ts.slice(0,16), now: s.now }));

// B. self-layer ledger sequences (freeze/revive cycles)
const selfEvents = db.prepare("SELECT at, item_id, layer, action, reason, gates_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id LIKE 'self:%' ORDER BY at").all(...T);
out.selfLedgerCount = selfEvents.length;
out.selfLedgerByAction = {};
for (const e of selfEvents) out.selfLedgerByAction[e.action] = (out.selfLedgerByAction[e.action] ?? 0) + 1;
// per item: count freeze occurrences and revivals
const byItem = new Map();
for (const e of selfEvents) { if (!byItem.has(e.item_id)) byItem.set(e.item_id, []); byItem.get(e.item_id).push(e); }
out.selfItems = [...byItem.entries()].map(([id, evs]) => ({
  id, n: evs.length,
  actions: evs.reduce((a,e)=>{a[e.action]=(a[e.action]??0)+1;return a;},{}),
  freezes: evs.filter(e=>e.action==="freeze").length,
  revives: evs.filter(e=>e.action==="update" && String(e.reason??"").includes("复活") || String(e.reason??"").includes("frozen → active")).length,
  last3: evs.slice(-3).map(e=>({ at:e.at, action:e.action, reason:String(e.reason??"").slice(0,60) })),
})).sort((a,b)=>b.n-a.n).slice(0, 10);

// C. any item with >=2 freezes (real oscillation)
const allEv = db.prepare("SELECT at, item_id, layer, action, reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action IN ('freeze','drift') ORDER BY at").all(...T);
const fz = new Map();
for (const e of allEv) { if (e.action !== "freeze") continue; fz.set(e.item_id, (fz.get(e.item_id) ?? 0) + 1); }
out.multiFreezeItems = [...fz.entries()].filter(([,n])=>n>=2).map(([id,n])=>({id,n})).slice(0,10);
out.freezeTotal = [...fz.values()].reduce((a,b)=>a+b,0);
out.freezeItems = fz.size;

// D. revive events total and per layer
const rev = db.prepare("SELECT at, item_id, layer, reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='update' AND (reason LIKE '%复活%' OR reason LIKE '%frozen → active%' OR reason LIKE '%degraded → active%') ORDER BY at").all(...T);
out.reviveCount = rev.length;
out.reviveByLayer = {};
for (const r of rev) out.reviveByLayer[r.layer] = (out.reviveByLayer[r.layer] ?? 0) + 1;
out.reviveLast5 = rev.slice(-5).map(r=>({ at:r.at, id:r.item_id, reason:String(r.reason).slice(0,70) }));

db.close();
fs.writeFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/r7a1-probe8.out.json", JSON.stringify(out, null, 1));
console.log("ok");
