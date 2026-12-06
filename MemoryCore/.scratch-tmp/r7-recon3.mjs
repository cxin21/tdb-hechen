import { readFileSync } from "node:fs";
const LOG = "D:/TDB/data/logs/persona-injection.jsonl";
const LEDGER = "D:/TDB/data/logs/soul-card-renders.jsonl";
const TEAM = "team-2k12lgb650", USER = "usr-2m7b1144d9", AGENT = "agt-2m7buribzz";
const to = Date.parse("2026-11-20T14:49:36.631Z"), from = Date.parse("2026-11-13T14:49:36.631Z");

const raw = readFileSync(LOG, "utf8").split("\n").filter((l) => l.trim());
console.log("LOG lines total", raw.length);
const evs = [];
let bad = 0;
for (const l of raw) { try { evs.push(JSON.parse(l)); } catch { bad++; } }
console.log("parsed", evs.length, "unparsable", bad);
const inWin = evs.filter((e) => { const t = Date.parse(e.ts); return t >= from && t <= to; });
console.log("in window(all identities)", inWin.length);

const isTest = (s) => /(?:^|\/)(?:test|r7probe|r7probe2|r7u|r7a|r7)(?:\/|$)|^t\/|\/a$|test|probe/i.test(s);
let excludedTest = 0, noIdentity = 0;
const tenantRows = { rows: 0, sectionRead: 0, cardBound: 0, cardBoundFailed: 0, cardEmpty: 0, otherRows: 0, cardBoundEmpty: 0 };
const sectionCardHashBySession = new Map();
let sectionCardHashCount = 0;
for (const e of inWin) {
  const id = e.identity;
  if (typeof id === "string" && isTest(id)) { excludedTest++; }
  const parts = typeof id === "string" ? id.split("/") : [];
  if (parts.length < 3 || parts.slice(0, 3).some((p) => p === "")) { noIdentity++; continue; }
  if (parts[0] !== TEAM || parts[2] !== AGENT) continue;
  if (parts[1] !== USER) continue;
  const named = e.event === "section-read" || e.event === "card-bound" || e.event === "card-bound-failed" || e.event === "card-empty";
  if (named) tenantRows.rows++;
  else tenantRows.otherRows++;
  if (e.event === "section-read") {
    tenantRows.sectionRead++;
    const h = e.cardHash;
    if (typeof h === "string" && /^[0-9a-f]{64}$/u.test(h) && e.sessionId) {
      sectionCardHashCount++;
      const s = sectionCardHashBySession.get(e.sessionId) ?? new Set();
      s.add(h); sectionCardHashBySession.set(e.sessionId, s);
    }
  } else if (e.event === "card-bound") tenantRows.cardBound += (typeof e.chars === "number" && e.chars > 0) ? 1 : 0, tenantRows.cardBoundEmpty += (typeof e.chars === "number" && e.chars > 0) ? 0 : 1;
  else if (e.event === "card-bound-failed") tenantRows.cardBoundFailed++;
  else if (e.event === "card-empty") tenantRows.cardEmpty++;
}
console.log("RECOMPUTED tenantRows", JSON.stringify(tenantRows));
console.log("RECOMPUTED excludedTestRows", excludedTest, "noIdentityRows", noIdentity);
console.log("RECOMPUTED sectionCardHashCount", sectionCardHashCount, "sessions with cardHash", sectionCardHashBySession.size);

// ledger
const led = readFileSync(LEDGER, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const ledWin = led.filter((r) => { const t = Date.parse(r.ts); return t >= from && t <= to && r.teamId === TEAM && r.userId === USER && r.agentId === AGENT; });
const ledHashes = new Set(ledWin.map((r) => r.textHash));
console.log("LEDGER rows(all)", led.length, "tenant+window rows", ledWin.length, "distinct hashes", ledHashes.size);
let textHashMatched = 0; const proofSessions = new Set();
for (const [s, hs] of sectionCardHashBySession) for (const h of hs) if (ledHashes.has(h)) { textHashMatched++; proofSessions.add(s); }
console.log("RECOMPUTED textHashMatched", textHashMatched, "sessionsWithProof", proofSessions.size);
