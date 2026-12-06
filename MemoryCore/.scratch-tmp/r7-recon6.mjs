import { readFileSync } from "node:fs";
const DIR = "D:/TDB/data/logs/recall/";
const FILES = [
  DIR + "recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl",
  DIR + "recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl",
];
const PLUGIN = "D:/TDB/data/logs/persona-injection.jsonl";
const from = Date.parse("2026-11-13T14:49:36.631Z");
let injRows = 0, volatileRows = 0, withPersona = 0, soulRows = 0, soulWithTurnChars = 0, soulWithTurn = 0;
let lastVolatileTs = null, lastVolatileSample = null;
const injSessions = new Set(), recallSessions = new Set();
const injBySession = new Map(), recallBySession = new Map();
for (const f of FILES) {
  let txt; try { txt = readFileSync(f, "utf8"); } catch { continue; }
  for (const line of txt.split("\n")) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (typeof o.ts !== "string") continue;
    const t = Date.parse(o.ts); if (!Number.isFinite(t) || t < from) continue;
    if (o.soul !== undefined) {
      soulRows++;
      if (typeof o.soul?.turnChars === "number") soulWithTurnChars++;
      if (typeof o.turn === "number") soulWithTurn++;
      if (o.sessionKey) { recallSessions.add(o.sessionKey); const l = recallBySession.get(o.sessionKey) ?? []; l.push(o); recallBySession.set(o.sessionKey, l); }
    }
    if (o.volatile !== undefined || o.card !== undefined) {
      injRows++;
      if (o.volatile !== undefined) {
        volatileRows++;
        if (o.volatile.personaChars !== undefined) withPersona++;
        if (lastVolatileTs === null || Date.parse(o.ts) > Date.parse(lastVolatileTs)) { lastVolatileTs = o.ts; lastVolatileSample = JSON.stringify(o.volatile); }
      }
      if (o.sessionKey) { injSessions.add(o.sessionKey); const l = injBySession.get(o.sessionKey) ?? []; l.push(o); injBySession.set(o.sessionKey, l); }
    }
  }
}
console.log("recall soul rows", soulRows, "with soul.turnChars", soulWithTurnChars, "with turn", soulWithTurn);
console.log("recall injection-ish rows", injRows, "with volatile", volatileRows, "with personaChars", withPersona);
console.log("last volatile row ts", lastVolatileTs, "sample", lastVolatileSample);
console.log("sessions: inj", injSessions.size, "recall", recallSessions.size);
let matched = 0, byTurn = 0, byHash = 0, byChars = 0, charsVerified = 0, charsUnverified = 0, mismatch = 0;
for (const [s, recallRows] of recallBySession) {
  const ins = injBySession.get(s);
  if (!ins || ins.length === 0) continue;
  matched++;
  const rowTurns = ins.map((r) => r.turn).filter((x) => typeof x === "number");
  const recallTurns = recallRows.map((r) => r.turn).filter((x) => typeof x === "number");
  const injHashes = ins.filter((r) => r.card && r.card.hash).map((r) => r.card.hash);
  const recallHashes = recallRows.map((r) => r.soul?.sessionInit?.hash).filter((h) => typeof h === "string" && h !== "");
  if (recallTurns.some((t) => rowTurns.includes(t))) byTurn++;
  else if (injHashes.some((h) => recallHashes.includes(h))) byHash++;
  const map = new Map();
  for (const r of recallRows) if (typeof r.turn === "number" && typeof r.soul?.turnChars === "number") map.set(r.turn, r.soul.turnChars);
  let verified = 0, mm = false;
  for (const r of ins) {
    const pc = r.volatile?.personaChars, t = r.turn;
    if (typeof pc !== "number" || typeof t !== "number") continue;
    const rc = map.get(t); if (rc === undefined) continue;
    verified++; if (rc !== pc) mm = true;
  }
  if (verified > 0) charsVerified++;
  else if (map.size > 0 && ins.some((r) => r.volatile !== undefined)) charsUnverified++;
  if (mm) mismatch++;
}
console.log("RECOMPUTED pairs", JSON.stringify({ matched, sessionsByTurn: byTurn, sessionsByHash: byHash, charsVerified, charsUnverified, charMismatch: mismatch }));
// plugin log sessions for cardBound comparison
const plugSessions = new Set();
for (const line of readFileSync(PLUGIN, "utf8").split("\n")) {
  if (!line.trim()) continue;
  let o; try { o = JSON.parse(line); } catch { continue; }
  const t = Date.parse(o.ts); if (!Number.isFinite(t) || t < from) continue;
  if (o.sessionId) plugSessions.add(o.sessionId);
}
console.log("plugin log sessions", plugSessions.size);
