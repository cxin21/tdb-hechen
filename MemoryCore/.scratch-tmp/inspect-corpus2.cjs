const c = require("D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json");
const s0 = c.sessions[0];
console.log("session keys", Object.keys(s0));
console.log(JSON.stringify(s0, null, 1).slice(0, 1400));
console.log("SIDS", c.sessions.map((s) => s.sessionKey || s.key || s.id || s.sessionId).join(","));
