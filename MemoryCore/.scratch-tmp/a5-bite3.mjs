
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const ROOT = "D:/TDB/td-agemem/MemoryCore";
const lib = await import(pathToFileURL(ROOT + "/scripts/typecheck-gate-lib.mjs").href);
const r = spawnSync(process.execPath, [ROOT + "/node_modules/typescript/bin/tsc", "-p", ROOT + "/tsconfig.typecheck.json", "--pretty", "false"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const cur = lib.parseDiagnostics(r.stdout || "");
const base = JSON.parse(readFileSync(ROOT + "/typecheck-baseline.json", "utf8"));
const g = (x) => JSON.stringify({ added: x.added.length, removed: x.removed.length, reclassified: x.reclassified.length });
const src = cur.byGroup;
// find a (file,code) slack group in baseline
const grpKeys = Object.keys(base.groups ?? {});
const slack = grpKeys.filter(k => (base.groups[k] ?? 0) > 0);
console.log("baseline groups", grpKeys.length, "sample", JSON.stringify(slack.slice(0,2)));
const hole = JSON.parse(JSON.stringify(base));
const chosen = slack[0];
hole.groups[chosen] = base.groups[chosen] - 1;
const fileOf = chosen.split("\u0000")[0];
hole.byFile[fileOf] = (base.byFile[fileOf] ?? 0) - 1;
hole.total = base.total - 1;
const hb = lib.compareDiagnostics(cur, hole);
console.log("HOLE baseline(-1 at", JSON.stringify(chosen).slice(0,80), ") ->", g(hb), "added:", JSON.stringify(hb.added.slice(0,2)));
// simulate a brand new error in a file at baseline 0
const wk = "src/core/soul/drift.ts";
const sim = { ...cur, byFile: { ...cur.byFile, [wk]: (cur.byFile[wk] ?? 0) + 3 }, byGroup: { ...cur.byGroup, [wk + "\u0000TS2532"]: 3 }, byCode: { ...cur.byCode, TS2532: 3 }, total: cur.total + 3 };
console.log("SIM +3 new error drift.ts ->", g(lib.compareDiagnostics(sim, base)), "added:", JSON.stringify(lib.compareDiagnostics(sim, base).added.slice(0,2)));
console.log("current: total", cur.total, "files", cur.fileCount, "| drift.ts errors", cur.byFile[wk] ?? 0, "| worker.ts", cur.byFile["src/core/soul/worker.ts"] ?? 0);
