
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const ROOT = "D:/TDB/td-agemem/MemoryCore";
const lib = await import(pathToFileURL(ROOT + "/scripts/typecheck-gate-lib.mjs").href);
const tsc = ROOT + "/node_modules/typescript/bin/tsc";
const r = spawnSync(process.execPath, [tsc, "-p", ROOT + "/tsconfig.typecheck.json", "--pretty", "false"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const cur = lib.parseDiagnostics(r.stdout || "");
const base = JSON.parse(readFileSync(ROOT + "/typecheck-baseline.json", "utf8"));
const fmt = (x) => JSON.stringify({ added: x.added.length, removed: x.removed.length, reclassified: x.reclassified.length });

const real = lib.compareDiagnostics(cur, base);
console.log("REAL baseline ->", fmt(real));

// 1) 收紧到当前值后仍 PASS？
const tight = JSON.parse(JSON.stringify(base));
tight.byFile = { ...cur.byFile };
tight.byGroup = { ...cur.byGroup };
tight.byCode = { ...cur.byCode };
tight.total = cur.total; tight.fileCount = cur.fileCount;
console.log("TIGHT baseline ->", fmt(lib.compareDiagnostics(cur, tight)));

// 2) 挖掉一条存量（模拟“新引入 1 条”落在松弛组里），门禁是否报红？
const slackKey = "src/core/lifecycle/__tests__/backfill-theme-aliases.test.ts\u0000TS2322";
const hole = JSON.parse(JSON.stringify(base));
hole.byFile = { ...base.byFile, "src/core/lifecycle/__tests__/backfill-theme-aliases.test.ts": (base.byFile["src/core/lifecycle/__tests__/backfill-theme-aliases.test.ts"] ?? 8) - 1 };
hole.byGroup = { ...base.byGroup, [slackKey]: (base.byGroup[slackKey] ?? 8) - 1 };
hole.byCode = { ...base.byCode, TS2322: (base.byCode.TS2322 ?? 60) - 1 };
hole.total = base.total - 1;
const bite = lib.compareDiagnostics(cur, hole);
console.log("HOLE(-1 in slack group) ->", fmt(bite), "added detail:", JSON.stringify(bite.added.slice(0, 3)));

// 3) 真实文件的真新增是否被抓：模拟 worker.ts 新增 1 条 TS2322
const newErr = JSON.parse(JSON.stringify(base));
const wk = "src/core/soul/worker.ts";
newErr.byFile = { ...base.byFile, [wk]: (base.byFile[wk] ?? 0) + 1 };
newErr.byGroup = { ...base.byGroup, [wk + "\u0000TS2322"]: 1 };
console.log("SIM new error in worker.ts ->", fmt(lib.compareDiagnostics({ ...cur, byFile: { ...cur.byFile, [wk]: (cur.byFile[wk] ?? 0) + 1 }, byGroup: { ...cur.byGroup, [wk + "\u0000TS2322"]: 1 }, total: cur.total + 1 }, base)));
console.log("workers current errors:", cur.byFile["src/core/soul/worker.ts"] ?? 0, "drift.ts:", cur.byFile["src/core/soul/drift.ts"] ?? 0, "card-service:", cur.byFile["src/core/soul/card-service.ts"] ?? 0);
console.log("current total", cur.total, "files", cur.fileCount);
