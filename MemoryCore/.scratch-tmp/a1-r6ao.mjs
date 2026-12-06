
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
const card = JSON.parse(readFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/card-now2.json","utf8"));
const d = card.data ?? card;
console.log("card version="+d.version, "chars="+d.chars, "hash="+d.hash, "textHash="+d.textHash, "blocks="+(d.blocks||[]).length);
const text = d.text || "";
const probes = ["宁可当场说这套技能我一条都用不了","宁可当场纠正自己上一轮报错的数字口径","不悄悄动他会感知到的现场","不碰没被点名的原文件"];
for (const p of probes) console.log("  inCard:", text.includes(p), "|", p);
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const s = db.prepare("SELECT id,ts,version,content_hash FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 3").all(...T);
console.log("latest snapshots:", JSON.stringify(s));
const tail = text.trim().split("\n").filter(l=>l.includes("persona-card")).join(" | ");
console.log("card tail comment:", tail);
db.close();
