
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650", "usr-2m7b1144d9", "agt-2m7buribzz"];
const rows = db.prepare("SELECT item_id, layer, state, valid_to, meta_json, text FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer IN ('values','narrative','boundary') ORDER BY layer").all(...T);
const card = JSON.parse(fs.readFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/card-after-declared.json", "utf8")).data.text;
for (const r of rows) {
  const meta = JSON.parse(r.meta_json || "{}");
  const head = String(r.text).replace(/\s+/gu, " ").slice(0, 30);
  const inCard = card.includes(head.slice(0, 16));
  console.log([r.layer, r.state, r.valid_to ? "validTo" : "-", meta.supersededBy ? "sup" : "-", inCard ? "IN_CARD" : "absent", head].join(" | "));
}
db.close();
