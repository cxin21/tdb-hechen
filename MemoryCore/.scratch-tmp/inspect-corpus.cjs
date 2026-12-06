const c = require("D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json");
console.log("keys", Object.keys(c), "sessions", c.sessions.length);
const s6 = c.sessions.filter((s) => /s0?6/.test(s.id) || s.id.startsWith("ft-s06"));
console.log("S6 count", s6.length);
console.log(JSON.stringify(s6[0], null, 1).slice(0, 1200));
const ids = c.sessions.map((s) => s.id);
console.log("ids", ids.join(","));
