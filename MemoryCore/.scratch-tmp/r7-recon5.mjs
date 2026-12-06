import { readFileSync } from "node:fs";
const FILES = ["D:/TDB/data/logs/persona-injection.jsonl", "D:/TDB/data/logs/persona-injection.jsonl.1"];
const LEDGER = "D:/TDB/data/logs/soul-card-renders.jsonl";
const TEAM = "team-2k12lgb650", USER = "usr-2m7b1144d9", AGENT = "agt-2m7buribzz";
const from = Date.parse("2026-11-13T14:49:36.631Z"), to = Date.parse("2026-11-20T14:49:36.631Z");
const TEST = /^(?:test-)|(?:-test$)|(?:-key$)/;
const isTest = (...p) => p.some((x) => typeof x === "string" && x !== "" && TEST.test(x));

const a = { rows: 0, sectionRead: 0, cardBound: 0, cardBoundEmpty: 0, cardBoundFailed: 0, cardEmpty: 0, otherRows: 0,
  excludedTestRows: 0, noIdentityRows: 0, sectionCardHashCount: 0,
  un: { sectionRead: 0, noCard: 0, emptySegment: 0, noSession: 0, cardBound: 0, cardBoundEmpty: 0, cardBoundFailed: 0, cleared: 0, unconfiguredCleared: 0, other: 0 } };
const secHash = new Map();
let inWin = 0;
for (const f of FILES) {
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let ev; try { ev = JSON.parse(line); } catch { continue; }
    const t = Date.parse(ev.ts);
    if (!Number.isFinite(t) || t < from || t > to) continue;
    inWin++;
    const identity = typeof ev.identity === "string" ? ev.identity : undefined;
    const sid = typeof ev.sessionId === "string" ? ev.sessionId : undefined;
    const parts = identity ? identity.split("/") : [];
    if (isTest(...parts)) {
      a.excludedTestRows++;
      const match = parts.length >= 3 && parts[0] === TEAM && parts[2] === AGENT && parts[1] === USER;
      if (!match) continue;
    }
    if (parts.length < 3 || parts.slice(0, 3).some((p) => p === "")) {
      a.noIdentityRows++;
      if (ev.event === "section-read") { a.un.sectionRead++; if (ev.reason === "no-card") a.un.noCard++; else if (ev.reason === "empty-segment") a.un.emptySegment++; else if (ev.sidSource === "none") a.un.noSession++; }
      if (ev.event === "card-bound") { const c = typeof ev.chars === "number" ? ev.chars : 0; if (c > 0) a.un.cardBound++; else a.un.cardBoundEmpty++; }
      if (ev.event === "card-bound-failed") a.un.cardBoundFailed++;
      if (ev.event === "card-cleared") { a.un.cleared++; if (ev.reason === "unconfigured") a.un.unconfiguredCleared++; }
      if (!["section-read", "card-bound", "card-bound-failed", "card-cleared"].includes(ev.event)) a.un.other++;
      continue;
    }
    if (parts[0] !== TEAM || parts[2] !== AGENT) continue;
    if (parts[1] !== USER) continue;
    if (["section-read", "card-bound", "card-bound-failed", "card-empty"].includes(ev.event)) a.rows++; else a.otherRows++;
    if (ev.event === "section-read") {
      a.sectionRead++;
      const h = typeof ev.cardHash === "string" ? ev.cardHash : undefined;
      if (h && /^[0-9a-f]{64}$/u.test(h) && sid) { a.sectionCardHashCount++; const s = secHash.get(sid) ?? new Set(); s.add(h); secHash.set(sid, s); }
    } else if (ev.event === "card-bound") { const c = typeof ev.chars === "number" ? ev.chars : 0; if (c > 0) a.cardBound++; else a.cardBoundEmpty++; }
    else if (ev.event === "card-bound-failed") a.cardBoundFailed++;
    else if (ev.event === "card-empty") a.cardEmpty++;
  }
}
console.log("WINDOW inWindowLines", inWin);
console.log("RECOMPUTED", JSON.stringify(a));
console.log("sessionsWithCardHash", secHash.size);

const led = readFileSync(LEDGER, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const ledWin = led.filter((r) => { const t = Date.parse(r.ts); return t >= from && t <= to && r.teamId === TEAM && r.userId === USER && r.agentId === AGENT; });
const hashes = new Set(ledWin.map((r) => r.textHash));
const sigs = new Set(); for (const r of ledWin) for (const s of r.signatures ?? []) sigs.add(s);
console.log("LEDGER windowRows", ledWin.length, "hashes", hashes.size, "signatures", sigs.size, JSON.stringify([...sigs]));
let matched = 0; const ps = new Set();
for (const [s, hs] of secHash) for (const h of hs) if (hashes.has(h)) { matched++; ps.add(s); }
console.log("textHashMatched", matched, "sessionsWithProof", ps.size);

// personaChars presence
let inj = 0, withPersonaChars = 0;
for (const f of ["D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl", "D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl"]) {
  let txt; try { txt = readFileSync(f, "utf8"); } catch { continue; }
  for (const line of txt.split("\n")) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.injection === undefined) continue;
    inj++;
    if (o.injection?.volatile?.personaChars !== undefined) withPersonaChars++;
  }
}
console.log("RECALL injectionRows", inj, "withPersonaChars", withPersonaChars);
