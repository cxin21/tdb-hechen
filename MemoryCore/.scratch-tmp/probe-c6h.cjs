
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"]
const ids = ["ep-5cc3b93d9ac756f7","ep-5e561f74b66cfa12","ep-96e6743604afb002","ep-54d5c3d05d6a14aa","ep-fd64c060f6e17870"]
for (const id of ids) {
  const e = db.prepare("SELECT episode_id, at, kind, title, user_stance, agent_stance, valence, arousal, affect_source, evidence_json, quote_json, signals_json FROM soul_episodes WHERE episode_id=?").get(id)
  if (!e) { console.log(id + " NOT FOUND"); continue }
  console.log("=== " + id + " at=" + e.at + " kind=" + e.kind + " title=" + String(e.title).slice(0,60))
  console.log("   v=" + e.valence + " a=" + e.arousal + " src=" + e.affect_source)
  console.log("   evidence=" + String(e.evidence_json).slice(0,200))
  console.log("   quote=" + String(e.quote_json).slice(0,200))
}
console.log("\n--- l1_records sample cols")
console.log(db.prepare("PRAGMA table_info(l1_records)").all().map(c=>c.name).join(","))
db.close()
