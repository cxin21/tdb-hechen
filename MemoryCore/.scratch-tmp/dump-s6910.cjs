const c = require("D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json");
for (const s of c.sessions) {
  if (!["S6","S9","S10"].includes(s.scene)) continue;
  console.log("###", s.scene, s.sessionKey, s.startAt, "participants=", JSON.stringify(s.participants), "expect=", JSON.stringify(s.expect));
  for (const t of s.turns) console.log("   ", t.role, (t.userId||"-"), "|", t.text.slice(0,80));
}
