import { readFileSync } from "node:fs";
const FILES = ["D:/TDB/data/logs/persona-injection.jsonl", "D:/TDB/data/logs/persona-injection.jsonl.1"];
const TEAM = "team-2k12lgb650", USER = "usr-2m7b1144d9", AGENT = "agt-2m7buribzz";
const to = Date.parse("2026-11-20T14:49:36.631Z"), from = Date.parse("2026-11-13T14:49:36.631Z");
const TEST = /^(?:test-)|(?:-test$)|(?:-key$)/;
const isTest = (...p) => p.some((x) => typeof x === "string" && x !== "" && TEST.test(x));

const agg = { rows:0, sectionRead:0, cardBound:0, cardBoundEmpty:0, cardBoundFailed:0, cardEmpty:0, otherRows:0,
  excludedTestRows:0, noIdentityRows:0, sectionCardHashCount:0,
  un: { sectionRead:0, noCard:0, emptySegment:0, noSession:0, cardBound:0, cardBoundEmpty:0, cardBoundFailed:0, cleared:0, unconfiguredCleared:0, other:0 } };
const secHash = new Map();
let parsedTotal = 0, inWin = 0;
for (const f of FILES) {
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let ev; try { ev = JSON.parse(line); } catch { continue; }
    parsedTotal++;
    const t = Date.parse(ev.ts); if (!Number.isFinite(t) || t < from) continue;
    inWin++;
    const identity = typeof ev.identity === "string" ? ev.identity : undefined;
    const sid = typeof ev.sessionId === "string" ? ev.sessionId : undefined;
    const parts = identity ? identity.split("/") : [];
    if (isTest(...parts)) { agg.excludedTestRows++; const evn = ev.event;
      const mt = parts.length >= 3 && parts[0] === TEAM && parts[2] === AGENT && parts[1] === USER;
      if (!mt) continue; }
    if (parts.length < 3 || parts.slice(0,3).some((p) => p === "")) {
      agg.noIdentityRows++;
      if (ev.event === "section-read") { agg.un.sectionRead++; if (ev.reason === "no-card") agg.un.noCard++; else if (ev.reason === "empty-segment") agg.un.emptySegment++; else if (ev.sidSource === "none") agg.un.noSession++; }
      if (ev.event === "card-bound") { const c = typeof ev.chars === "number" ? ev.chars : 0; if (c > 0) agg.un.cardBound++; else agg.un.cardBoundEmpty++; }
      if (ev.event === "card-bound-failed") { agg.un.cardBoundFailed++; }
      if (ev.event === "card-cleared") { agg.un.cleared++; if (ev.reason === "unconfigured") agg.un.unconfiguredCleared++; }
      if (!["section-read","card-bound","card-bound-failed","card-cleared"].includes(ev.event)) agg.un.other++;
      continue;
    }
    if (parts[0] !== TEAM || parts[2] !== AGENT) continue;
    if (parts[1] !== USER) continue;
    const named = ["section-read","card-bound","card-bound-failed","card-empty"].includes(ev.event);
    if (named) agg.rows++; else agg.otherRows++;
    if (ev.event === "section-read") { agg.sectionRead++;
      const h = typeof ev.cardHash === "string" ? ev.cardHash : undefined;
      if (h && /^[0-9a-f]{64}$/u.test(h) && sid) { agg.sectionCardHashCount++; const s = secHash.get(sid) ?? new Set(); s.add(h); secHash.set(sid, s); } }
    else if (ev.event === "card-bound") { const c = typeof ev.chars === "number" ? ev.chars : 0; if (c > 0) agg.cardBound++; else agg.cardBoundEmpty++; }
    else if (ev.event === "card-bound-failed") agg.cardBoundFailed++;
    else if (ev.event === "card-empty") agg.cardEmpty++;
  }
}
console.log("parsed", parsedTotal, "inWindow", inWin);
console.log("AGG", JSON.stringify(agg));
console.log("sessionsWithCardHash", secHash.size);

const led = readFileSync("D:/TDB/data/logs/soul-card-renders.jsonl","utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const ledWin = led.filter((r) => { const t = Date.parse(r.ts); return t >= from && t <= to && r.teamId === TEAM && r.userId === USER && r.agentId === AGENT; });
const hashes = new Set(ledWin.map((r) => r.textHash));
const sigs = new Set(); for (const r of ledWin) for (const s of r.signatures ?? []) sigs.add(s);
console.log("LEDGER window rows", ledWin.length, "hashes", hashes.size, "signatures", sigs.size, JSON.stringify([...sigs]));
let matched = 0; const ps = new Set();
for (const [s, hs] of secHash) for (const h of hs) if (hashes.has(h)) { matched++; ps.add(s); }
console.log("textHashMatched", matched, "sessionsWithProof", ps.size);
