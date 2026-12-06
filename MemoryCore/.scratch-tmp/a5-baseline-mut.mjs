
import { readFileSync, writeFileSync } from "node:fs";
const p = "D:/TDB/td-agemem/MemoryCore/typecheck-baseline.json";
const b = JSON.parse(readFileSync(p, "utf8"));
console.log("baseline keys", Object.keys(b).join(","));
const byCode = b.byFileCode ?? b.by_file_code ?? null;
let changed = null;
const out = JSON.parse(JSON.stringify(b));
const target = out.byFileCode ?? out.by_file_code;
if (target) {
  for (const f of Object.keys(target)) {
    const codes = target[f];
    for (const c of Object.keys(codes)) {
      const v = codes[c];
      if (typeof v === "number" && v > 1) { codes[c] = v - 1; changed = f + " | " + c + " : " + v + " -> " + (v - 1); break; }
    }
    if (changed) break;
  }
}
console.log("mutated:", changed);
writeFileSync("D:/TDB/td-agemem/MemoryCore/.scratch-tmp/baseline-minus1.json", JSON.stringify(out, null, 2));
console.log("written");
