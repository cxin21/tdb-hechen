import { DatabaseSync } from "node:sqlite";
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const qs = new URLSearchParams({ team: T.team, user: T.user, agent: T.agent });
const base = "http://127.0.0.1:8420";
const j = async (p) => (await fetch(base + p)).json();

const card = await j("/v3/soul/card?" + qs + "&audit=1");
const d = card.data ?? card;
console.log("=== CARD ===");
console.log("version", d.version, "hash", String(d.hash).slice(0, 16), "chars", (d.text ?? "").length, "sections", (d.sections ?? []).length);
for (const s of d.sections ?? []) {
  const lines = String(s.text ?? "").split("\n").filter((x) => x.trim().length > 0);
  console.log(" -", s.name, "lines", lines.length, "chars", String(s.text ?? "").length, "src", s.source ?? "-", "conf", s.confidence ?? "-");
  if (s.name === "character") console.log("   >> " + lines.join(" / "));
}
const layers = {};
for (const it of d.items ?? []) layers[it.layer] = (layers[it.layer] ?? 0) + 1;
console.log("items by layer", JSON.stringify(layers));

const turn = await j("/v3/soul/turn?" + qs + "&audit=1");
const t = turn.data ?? turn;
console.log("=== TURN ===");
console.log("chars", (t.text ?? "").length, "stateHash", t.state?.stateHash, "mood", t.state?.mood?.valence);
console.log("TEXT>> " + t.text);

const st = await j("/v3/soul/injection/stats?" + qs);
const sd = st.data ?? st;
console.log("=== STATS ===");
console.log(JSON.stringify({ proof: sd.proof, pairs: sd.pairs, usage: sd.usage, volatileCounts: sd.volatileCounts, lastCard: sd.lastCard, lastVolatile: sd.lastVolatile, rows: sd.rows, byReason: sd.byReason }, null, 1).slice(0, 2200));

const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
console.log("=== SNAPSHOTS ===");
console.log(JSON.stringify(db.prepare("SELECT version, substr(card_hash,1,16) h, created_at, length(card_text) len FROM soul_snapshots ORDER BY version DESC LIMIT 4").all()));
console.log("=== HOLD LEDGER ===");
try {
  console.log(JSON.stringify(db.prepare("SELECT at, item_id, note FROM soul_ledger WHERE note LIKE '%hold%' ORDER BY at DESC LIMIT 3").all()));
} catch (e) { console.log("ledger-err", String(e).slice(0, 120)); }
console.log("=== VALUES LAYER ===");
console.log(JSON.stringify(db.prepare("SELECT state, COUNT(*) n, ROUND(SUM(weight),2) w FROM soul_persona WHERE layer IN ('values','boundary','narrative') GROUP BY layer, state").all()));
