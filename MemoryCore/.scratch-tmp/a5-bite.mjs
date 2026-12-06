
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const ROOT = "D:/TDB/td-agemem/MemoryCore";
const lib = await import(pathToFileURL(ROOT + "/scripts/typecheck-gate-lib.mjs").href);
const tsc = ROOT + "/node_modules/typescript/bin/tsc";
const r = spawnSync(process.execPath, [tsc, "-p", ROOT + "/tsconfig.typecheck.json", "--pretty", "false"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const cur = lib.parseDiagnostics(r.stdout || "", r.stderr || "");
const base = JSON.parse(readFileSync(ROOT + "/typecheck-baseline.json", "utf8"));
const keys = Object.keys(cur.groups ?? {});
console.log("current groups", keys.length);
const key = keys.find(k => (base.groups ?? {})[k] !== undefined);
console.log("pick key present in baseline:", JSON.stringify(key), "cur=", cur.groups[key], "base=", base.groups?.[key]);
const mut = JSON.parse(JSON.stringify(base));
// 清掉该组基线里的存量，看门禁是否真的会因“新增 1 条”而红
mut.groups[key] = (mut.groups[key] ?? 0) - 1;
mut.total = (mut.total ?? 0) - 1;
mut.byCode = mut.byCode ?? {};
mut.byFile = mut.byFile ?? {};
const fp = key.split("\u0000");
mut.byFile[fp[0]] = Math.max(0, (mut.byFile[fp[0]] ?? 0) - 1);
writeFileSync(ROOT + "/.scratch-tmp/baseline-bite.json", JSON.stringify(mut, null, 2));
console.log("mutated baseline written; now run gate with it");
