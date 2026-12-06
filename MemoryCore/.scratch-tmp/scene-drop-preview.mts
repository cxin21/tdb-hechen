import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { applyStructuredFormDetailed } from "../src/core/scene/scene-structured.js";

const dir = process.argv[2];
if (!dir) throw new Error("usage: scene-drop-preview.mts <scene_blocks dir>");
const files = readdirSync(dir).filter((f) => f.endsWith(".md"));
let totalClaims = 0;
let totalEvents = 0;
const rows: string[] = [];
for (const f of files) {
  const raw = readFileSync(join(dir, f), "utf-8");
  if (raw.trim() === "" || raw.trim() === "[DELETED]") continue;
  const r = applyStructuredFormDetailed({ raw, previousRaw: null, maxBlockBytes: 4096 });
  totalClaims += r.droppedClaims;
  totalEvents += r.droppedEvents;
  rows.push(`${f}\tbytes=${Buffer.byteLength(raw, "utf-8")}\tdropClaims=${r.droppedClaims}\tdropEvents=${r.droppedEvents}`);
}
rows.sort((a, b) => b.localeCompare(a));
console.log(rows.join("\n"));
console.log(`--- blocks=${files.length} totalDropClaims=${totalClaims} totalDropEvents=${totalEvents}`);
