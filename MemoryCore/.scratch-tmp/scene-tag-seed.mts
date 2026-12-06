import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSceneBlock } from "../src/core/scene/scene-format.js";
import { appendTagSnapshot, readLatestKeywordsByBlock, readTagGrowth } from "../src/core/scene/scene-tag-ledger.js";

const dir = process.argv[2];
const ledger = process.argv[3];
if (!dir || !ledger) throw new Error("usage: <scene_blocks dir> <ledger path>");
const existing = readLatestKeywordsByBlock(ledger);
const ts = new Date().toISOString();
let seed = 0;
const all = new Set<string>();
for (const f of readdirSync(dir).filter((x) => x.endsWith(".md"))) {
  const raw = readFileSync(join(dir, f), "utf-8");
  if (raw.trim() === "" || raw.trim() === "[DELETED]") continue;
  const kws = parseSceneBlock(raw, f).meta.keywords ?? [];
  for (const k of kws) all.add(k);
  if (!existing.has(f)) {
    appendTagSnapshot(ledger, { ts, block: f, keywords: kws });
    seed++;
  }
}
const latest = readLatestKeywordsByBlock(ledger);
const g = readTagGrowth(ledger, 0);
console.log(JSON.stringify({ seeded: seed, blocks: latest.size, distinctKeywords: all.size, growth: { rows: g.rows, blocks: g.blocks, net: g.net } }, null, 1));
console.log("keywords:", [...all].join(" / "));
