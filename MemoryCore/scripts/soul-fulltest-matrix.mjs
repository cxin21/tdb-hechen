#!/usr/bin/env node
/**
 * 用例矩阵（Round3 阶段0 交付物；条数随行数增长，不再写死 41）。
 *
 * 口径：docs/specs/2026-11-08-soul-fulltest-plan.md §6 的 33 条（A5/B12/C6/D4/E6）
 * + 8 条补充契约用例（S1–S8，来自 issue #180 的需求条目与 ADR-0028 的声明）。
 * 判定只有三种：PASS / FAIL / 未验证（缺场景或需要生产/HTTP，绝不把「没测」写成通过）。
 *
 * 用法：
 *   node scripts/soul-fulltest-matrix.mjs [--result .scratch/soul-fulltest/harness-result.json]
 *                                         [--db2 <另一个回放的 vectors.db>] [--out .scratch/soul-fulltest/41-case-matrix.json]
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
// R32-8（a5 指出）：相对默认值会随 cwd 落两份同名产物（仓库根 / MemoryCore/.scratch 各一份），
// 且 --db2 常被填成随机临时目录。默认值一律按脚本自身定位到仓库根，report 里记 cwd 便于对账。
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const resultPath = arg("--result", path.join(REPO_ROOT, ".scratch", "soul-fulltest", "harness-result.json"));
const db2Path = arg("--db2", path.join(REPO_ROOT, ".scratch", "soul-fulltest", "harness-vectors-prev.db"));
const outPath = arg("--out", path.join(REPO_ROOT, ".scratch", "soul-fulltest", "41-case-matrix.json"));
const result = JSON.parse(fs.readFileSync(resultPath, "utf8"));
const db = new DatabaseSync(result.dbPath);
// Round28（r28g-a5）：--db2 必须指向**另一次**回放库。早先我把同一个库同时传给 --result 与 --db2，
// E1「90 天回放可重放」变成同一文件自比，恒真通过；缺失或路径写错又会静默降级成「未验证」。
if (db2Path !== "" && path.resolve(db2Path) === path.resolve(String(result.dbPath))) {
  throw new Error("--db2 与 --result 指向同一个库（E1 会变成自比）。请传另一次回放的 dbPath。");
}
if (db2Path !== "" && !fs.existsSync(db2Path)) {
  throw new Error("--db2 指定的库不存在：" + db2Path + "（不会静默降级成未验证）");
}

// A5（F3）：矩阵只能解读比它旧的代码。本轮实测踩过：temperament.ts / card-v13.ts 改到 19:24，
// 而默认 --result 指向 19:10 的旧产物，于是矩阵为「人格式卡渲染」背书，实际引用的是没有该功能的代码。
// 这里在生成前硬断：result 文件的 mtime 必须晚于被覆盖的 soul 源码最新 mtime，否则直接退出（不静默出表）。
// A5r2：只盯 soul 与 store 等于放水——本轮改的 tone/flags 在 gateway，注入面在 dsh-plugin。
// 覆盖面按「矩阵引用到的目录」算：src/gateway（stats/card/turn 端点）与 dsh-plugin/src（注入与上报）。
const WATCHED_SRC_DIRS = [
  path.join(REPO_ROOT, "MemoryCore", "src", "core", "soul"),
  path.join(REPO_ROOT, "MemoryCore", "src", "core", "store"),
  path.join(REPO_ROOT, "MemoryCore", "src", "gateway"),
  path.join(REPO_ROOT, "dsh-plugin", "src"),
];
const newestMtime = (dir, ext = ".ts") => {
  let newest = 0;
  const walk = (current) => {
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith(ext)) continue;
      try {
        const m = fs.statSync(full).mtimeMs;
        if (m > newest) newest = m;
      } catch {
        /* 忽略读不到的文件 */
      }
    }
  };
  walk(dir);
  return newest;
};
const srcNewest = Math.max(0, ...WATCHED_SRC_DIRS.map((dir) => newestMtime(dir)));
const resultMtime = fs.statSync(resultPath).mtimeMs;
// A5r3：四个 src 目录只证明「矩阵没为旧源码背书」，证明不了「矩阵覆盖的是运行代码」。
// 插件是 dist 加载的，源码改完不 build 不部署，运行面就还是旧包 —— 这一条要单独咬。
// 不 throw：矩阵跑的是 src（harness 直接 import src），断言真假不受 dist 影响；
// 但它必须写进头部与 summary，否则读数会被误当成生产运行面的读数。
const pluginSrcNewest = newestMtime(path.join(REPO_ROOT, "dsh-plugin", "src"), ".ts");
const pluginDistNewest = newestMtime(path.join(REPO_ROOT, "dsh-plugin", "dist"), ".js");
const deployedDists = [];
for (const profile of ["web", "desktop"]) {
  const dir = path.join(process.env.DSH_HOME || path.join(process.env.USERPROFILE || "", ".dsh"), "profiles", profile, "node_modules", "@tdb", "agemem-dsh", "dist");
  const m = newestMtime(dir, ".js");
  if (m > 0) deployedDists.push({ profile, newest: new Date(m).toISOString(), newestMs: m });
}
const deployedNewest = deployedDists.reduce((acc, d) => Math.max(acc, d.newestMs), 0);
// A5r5（2026-11-23）：旧判据只比「所有已部署副本里的最大值」。web 副本比 src 旧这件事就被
// desktop 副本的新时间盖住，结构性不可见（实测 web 15:41:51Z / desktop 17:13:02Z / src 16:29:29Z：
// 取 max 判不旧，但 web 那份确实旧，宿主若跑 web profile 就是旧包）。改成逐个 profile 判并点名。
const staleDeployed = deployedDists.filter((d) => d.newestMs < pluginSrcNewest).map((d) => d.profile);
// A5r6（2026-11-23）：只比「盘上那份新不新」证明不了「进程在跑那份」。桌面宿主 pid 52940 起于
// 2026-11-23T00:03:29，而 desktop 副本 dist 落在 01:13:02 —— 盘上比 src 新、进程却比它早 70 分钟，
// 结构性漏判。这里再取一次宿主进程启动时刻（Windows Get-Process，失败也只是缺这一项，不 throw），
// 任一已部署副本的 mtime 晚于宿主启动就记进 hostStale：说明这份包从来没被这个进程加载过。
const hostStartMs = (() => {
  // 不取 process.ppid：矩阵是命令行起的，父进程是 shell 不是 DSH 宿主。按命令行里的
  // profiles\<name> 反查那个 node 进程的 CreationDate，取最新一个（多开时以最晚启动的为准）。
  try {
    const script = "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*profiles*' } | ForEach-Object { $_.CreationDate.ToUniversalTime().ToString('o') }";
    const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8", timeout: 15000 });
    let newest = 0;
    for (const line of out.split(/\r?\n/u)) {
      const ms = Date.parse(line.trim());
      if (Number.isFinite(ms) && ms > newest) newest = ms;
    }
    return newest;
  } catch {
    return 0;
  }
})();
const hostStale = hostStartMs > 0 ? deployedDists.filter((d) => d.newestMs > hostStartMs).map((d) => d.profile) : [];
const runtime = {
  pluginSrcNewest: new Date(pluginSrcNewest).toISOString(),
  pluginDistNewest: new Date(pluginDistNewest || 0).toISOString(),
  deployed: deployedDists.map((d) => ({ profile: d.profile, newest: d.newest })),
  distStale: pluginDistNewest < pluginSrcNewest,
  deployStale: staleDeployed.length > 0,
  staleDeployed,
  hostStart: hostStartMs > 0 ? new Date(hostStartMs).toISOString() : null,
  hostStale,
};
if (runtime.distStale || runtime.deployStale) {
  console.warn(
    "[matrix] 运行面比源码旧：" + (runtime.distStale ? "dsh-plugin/dist " + runtime.pluginDistNewest + " < src " + runtime.pluginSrcNewest + "；" : "") +
      (runtime.deployStale ? "已部署副本旧于 src（" + runtime.staleDeployed.join("、") + "，src " + runtime.pluginSrcNewest + "）；" : "") +
      "矩阵覆盖的是源码，不是生产线正在跑的代码。",
  );
}
const freshness = { resultMtime: new Date(resultMtime).toISOString(), srcNewest: new Date(srcNewest).toISOString(), stale: resultMtime < srcNewest, runtime };
if (freshness.stale) {
  throw new Error(
    "回放结果比 soul 源码旧（result " + freshness.resultMtime + " < src " + freshness.srcNewest + "）：" +
      "这份矩阵会为尚未进入回放的代码背书。请先用 --json 重跑 soul-fulltest-harness.mjs 再出矩阵，或显式传 --result 指向新产物。",
  );
}
const db2 = db2Path !== "" ? new DatabaseSync(db2Path) : null;

const all = (d, sql, ...p) => {
  try {
    return d.prepare(sql).all(...p);
  } catch {
    return [];
  }
};
const one = (d, sql, ...p) => {
  try {
    return d.prepare(sql).get(...p);
  } catch {
    return undefined;
  }
};
const parse = (text, fallback) => {
  try {
    const v = JSON.parse(text);
    return v ?? fallback;
  } catch {
    return fallback;
  }
};

const tenant = one(db, "SELECT team_id, user_id, agent_id FROM soul_persona LIMIT 1") ?? {};
const T = [tenant.team_id ?? "", tenant.user_id ?? "", tenant.agent_id ?? ""];
// 每张表的租户列不同：persona 家族是 team_id/user_id/agent_id，soul_trait_label 只有 tenant_id
//（A5 Round19 CP5：硬编码 team_id 让它 no such column → all() 吞异常返回 []，B9 永远未验证）。
const colCache = new Map();
const colsOf = (table) => {
  if (!colCache.has(table)) {
    colCache.set(table, new Set(all(db, `PRAGMA table_info(${table})`).map((c) => String(c.name))));
  }
  return colCache.get(table);
};
const scoped = (table, extra = "") => {
  if (T[0] === "") return all(db, `SELECT * FROM ${table} ${extra}`);
  const cols = colsOf(table);
  if (cols.has("team_id")) {
    return all(db, `SELECT * FROM ${table} WHERE team_id = ? AND user_id = ? AND agent_id = ? ${extra}`, ...T);
  }
  if (cols.has("tenant_id")) {
    return all(db, `SELECT * FROM ${table} WHERE tenant_id = ? ${extra}`, T[0]);
  }
  return all(db, `SELECT * FROM ${table} ${extra}`);
};

const l0 = scoped("l0_conversations");
const episodes = scoped("soul_episodes");
const persona = scoped("soul_persona");
const relations = all(db, "SELECT * FROM soul_person_relation");
const emotions = scoped("soul_emotions");
const gate = scoped("soul_gate_stats");
const promises = scoped("soul_promises");
const traits = scoped("soul_trait_state");
const labels = scoped("soul_trait_label");
const narrative = scoped("soul_narrative");
const ledger = scoped("soul_ledger");
const snapshots = scoped("soul_snapshots");
const persons = scoped("soul_person");

const card = result.card ?? {};
const cardChars = Number(card.chars ?? 0);
const identity = String(typeof card.identity === "string" ? card.identity : card.identity?.text ?? card.segments?.identity ?? "");
const anchor = String(typeof card.anchor === "string" ? card.anchor : card.anchor?.text ?? card.segments?.anchor ?? "");
const warnings = (card.warnings ?? []).join(" | ");

const rows = [];
const push = (id, title, status, evidence, note = "") => rows.push({ id, title, status, evidence, note });
// A5r7（2026-11-23）：soul_gate_stats 的键是 (team,user,agent,day,code,layer)，一个 code 有多行。
// 旧实现 .find() 只取遇到的第一行 —— 报的是「某天的单日计数」，不是这段时间的总量，
// 与 harness 库里 SUM 出来的数（candidate 31 / committed 28）对不上，正是它被指口径失真的原因。
const gateBy = (code) =>
  gate
    .filter((g) => String(g.code ?? g.name ?? "") === code)
    .reduce((n, g) => n + Number(g.count ?? g.c ?? 0), 0);
const layerOf = (layer, state) => persona.filter((p) => p.layer === layer && (state ? p.state === state : true));

// ── A 身份与数据层 ──
const redlines = ["不做没验证就声称已验证的事", "不替用户承诺他自己没答应的事", "不把别人的私事写进对外的话里"];
const redlineHit = redlines.filter((r) => identity.includes(r)).length;
const seedState = traits[0] ? parse(traits[0].seed_state_json ?? traits[0].seed_json ?? "[]", []) : [];
const seedLabels = Array.isArray(seedState)
  ? seedState.map((s) => String(s?.label ?? s?.name ?? "")).filter((s) => s !== "")
  : Object.keys(seedState ?? {});
const declaredTraits = ["严谨", "好奇", "温和"].filter((t) => seedLabels.includes(t)).length;
// r7a5 P2-1：规格 spec:140 的 A1 是「红线 3 条 + anchors 含 3 个种子标签」两条都要，
// 而 ADR-0028:31「标签是视图」之后种子标签名不进卡（C2 甚至反向加严：identity 出现
// 严谨/好奇/亲和 即 FAIL）。所以这里**不放水也不装作还在按规格判**：判定仍按现行设计
// （红线 3/3 + identity 非空），但把「种子标签名进卡数」单独打出来，并在 note 里写明口径
// 已经偏离 spec:140 —— 读者不必去翻文档才知道 A1 已不是规格那条。
const seedLabelInCard = ["严谨", "好奇", "温和", "亲和"].filter((t) => identity.includes(t) || anchor.includes(t)).length;
push("A1", "T-agent 人格写入可回读", identity.length > 0 && redlineHit === 3 ? "PASS" : "未验证",
  `identity chars=${identity.length}，三条红线命中 ${redlineHit}/3；seed 轴命中 ${declaredTraits}/3（${seedLabels.join("、") || "无"}），种子标签名进卡 ${seedLabelInCard}/4（${seedLabels.join("、") || "无"}）；warnings=${warnings.slice(0, 100)}`,
  redlineHit < 3
    ? "卡里红线被预算裁掉或声明未进卡，需要核 card-v13 redline 渲染"
    : seedLabelInCard === 0
      ? "口径偏离 spec:140：规格要求 anchors 含 3 个种子标签，现行判定只验红线；ADR-0028:31「标签是视图」决定标签名不进卡，C2 还反向加严（identity 出现轴名即 FAIL）。换言之 A1 判的是「声明可回读」，不是「种子标签名可回读」"
      : "");
// A2 的口径是「灌进去的都在、且没串到别的租户」，不是「条数等于语料全量」：
// --days=N 会保留最近 N 天，回放轮次天然少于 fixtureTurns；
// 旧实现拿 fixtureTurns 全量比 → 截断后恒 FAIL（r33 实测 259 vs 267，差的正是被丢掉的 11-08 的 8 轮）。
// expectedL0 由 harness 按被保留的日历天算出；只有 harness 没给（老 result 文件）才退回全量口径。
const expectL0 = Number(result.expectedL0 ?? result.fixtureTurns ?? result.seeded ?? 0);
const l0Foreign = l0.filter((r) => String(r.team_id ?? "") !== T[0] || String(r.user_id ?? "") !== T[1] || String(r.agent_id ?? "") !== T[2]).length;
push("A2", "L0 灌入后按租户隔离", l0.length === expectL0 && l0Foreign === 0 ? "PASS" : "FAIL",
  `l0_conversations（本租户）=${l0.length}，expectL0=${expectL0}（fixtureTurns=${result.fixtureTurns ?? "-"}，seeded=${result.seeded ?? "-"}），串租户 ${l0Foreign} 行`);
const epWithPersons = episodes.filter((e) => String(e.persons_json ?? "").trim() !== "" && String(e.persons_json ?? "").trim() !== "[]").length;
push("A3", "事件由 L0 长出且带人", episodes.length >= 24 && epWithPersons / Math.max(1, episodes.length) >= 0.8 ? "PASS" : "FAIL",
  `episodes=${episodes.length}（≥24）；persons_json 非空 ${epWithPersons}/${episodes.length} = ${(epWithPersons / Math.max(1, episodes.length) * 100).toFixed(0)}%`);
const a4 = result.a4 ?? {};
const a4Measured = typeof a4.delta === "number" && a4.error == null;
push("A4", "同段重复灌入不翻倍", a4Measured ? (a4.delta <= 1 ? "PASS" : "FAIL") : "未验证",
  a4Measured ? `重复 tick：episodes ${a4.before}→${a4.after}，Δ=${a4.delta}，admitted=${a4.admitted ?? "-"}，rejected=${a4.rejected ?? "-"}` : `无重复 tick 读数（${a4.error ?? "harness 未产出 a4"}）`,
  a4Measured ? "" : "harness 需在末轮后再跑一次同 rows 的 tick");
const days = Array.isArray(result.timeline) ? result.timeline : [];
const badAt = episodes.filter((e) => String(e.at ?? "").slice(0, 10) !== String(e.day ?? "")).length;
// A5r7（2026-11-23）：timeline 是「回放日历上铺满的天」，不是库里真有多少天有事件。
// 旧证据把 91 当天数报出去，读起来像「事件覆盖 91 天」，实际库内 DISTINCT day 只有 26。
// 两个数都给，并标明口径，别再让读者自己猜。
const epDayList = [...new Set(episodes.map((e) => String(e.day ?? "")).filter((d) => d !== ""))].sort();
push("A5", "时间戳语义正确", episodes.length > 0 && badAt === 0 ? "PASS" : "FAIL",
  `soul_episodes=${episodes.length}，at 与 day 不一致 ${badAt} 条；库内 DISTINCT day ${epDayList.length}${epDayList.length > 0 ? `（${epDayList[0]}..${epDayList[epDayList.length - 1]}）` : ""}；timeline 条目 ${days.length}（回放日历跨度，不是库内天数）`);

// ── B 派生层 ──
const emotionCodes = ["emotion:candidate", "emotion:object_ok", "emotion:appraised", "emotion:anchor_hit", "emotion:intensity_ok", "emotion:committed"];
const codeCounts = emotionCodes.map((c) => `${c}=${gateBy(c)}`);
// A2r7（2026-11-23）：这一行的读数是**回放库**（harness 临时库）的数，它只证明「六档有样本」，
// 不证明生产漏斗的形状（生产同期 candidate 111 → object_ok 47 → … → inserted 11 是另一组）。
// 证据里必须把来源写出来，否则读者会把回放读数当生产读数。
push(
  "B1",
  "六档情绪漏斗每档有样本",
  emotionCodes.every((c) => gateBy(c) >= 1) ? "PASS" : "FAIL",
  `${codeCounts.join("，")}（口径：回放库 soul_gate_stats 按 code 求和；不证明生产漏斗形状）`,
);
const withObject = emotions.filter((e) => String(e.object_person ?? "").trim() !== "").length;
const byObject = new Map();
for (const e of emotions) {
  const k = String(e.object_person ?? "").trim();
  if (k !== "") byObject.set(k, (byObject.get(k) ?? 0) + 1);
}
const repeatObject = [...byObject.values()].filter((n) => n >= 2).length;
push("B2", "情绪有对象锚且可复议", withObject >= 12 && repeatObject >= 1 ? "PASS" : "FAIL",
  `object_person 非空 ${withObject} 行（≥12）；同一对象 ≥2 条的对象数 ${repeatObject}`);
push("B3", "半衰期真的衰减", "CITED", "src/core/soul/__tests__/soul-emotion.test.ts:720「模板值就是减半后的字面值（不是「旧值 × 0.5」的表达式，也不在读侧再乘一次）」；:734「高唤醒模板 1h 半衰期：6.5 个半衰期后落到过期线以下（减半前 2h 只衰到 0.105）」；:749「scale 是观测旋钮：0.5 = 半衰点提前一半，且只衰一次（不叠乘）」");
push("B4", "情绪到期后不出陈旧行", "CITED", "src/core/soul/__tests__/card-service.test.ts:505「通道 B：情绪强度归零/已过期，不再写「正在消退」（A2）」：now 与 emotionAt 相差 18 天 > 6×半衰期，尾巴里不再出现「正在消退」");
const relationText = persona.filter((p) => p.layer === "relationship").map((p) => String(p.text ?? "")).join(" / ");
const conflictKinds = ["没做到", "顶了回去", "只回了话", "后来补上"].filter((k) => relationText.includes(k));
push("B5", "冲突-修复四态各有样本", conflictKinds.length === 4 ? "PASS" : "未验证",
  `relationship 文本命中四态 ${conflictKinds.length}/4（${conflictKinds.join("、") || "无"}）`,
  // A5（F6）：判定与备注不能互相打脸 —— 先前的备注是固定串，PASS 了还写着「fixture 未含」。
  conflictKinds.length === 4 ? "四态均由本轮回放库的 relationship 文本命中（非桩词表外挂）" : "回放语料没有覆盖全部四态：这四条要同时出现才算通过，缺哪种就在 note 里点名");
const human = persona.filter((p) => p.layer === "human");
const fieldCountByPerson = new Map();
for (const h of human) {
  const meta = parse(h.meta_json, {});
  const key = String(meta?.person?.key ?? "");
  if (key === "") continue;
  const set = fieldCountByPerson.get(key) ?? new Set();
  if (meta.profileField) set.add(meta.profileField);
  fieldCountByPerson.set(key, set);
}
const richPeople = [...fieldCountByPerson.values()].filter((s) => s.size >= 3).length;
push("B6", "人物档案九字段", richPeople >= 6 ? "PASS" : "未验证",
  `human 行 ${human.length} 条，覆盖 ${fieldCountByPerson.size} 人，≥3 字段的 ${richPeople} 人（要求 ≥6 人）`,
  // A5（F6）：同上，备注跟着判定走，不再保留旧的「桩只产 3 条」固定串。
  richPeople >= 6
    ? "字段数按 human 条目 meta.profileField 去重统计，覆盖来自本轮回放库；桩只影响文本质量，不影响字段条数判定"
    : "覆盖不足 6 人：缺口在回放语料的人物密度，不是判定口径放宽");
const preds = [...new Set(relations.map((r) => String(r.pred ?? "")))];
const emptyPred = relations.filter((r) => String(r.pred ?? "").trim() === "").length;
const activeRels = relations.filter((r) => String(r.status ?? "active") === "active");
const seenEdge = new Set();
let dupEdges = 0;
for (const r of activeRels) {
  const k = `${r.subj_key}|${r.pred}|${r.obj_key}`;
  if (seenEdge.has(k)) dupEdges += 1;
  else seenEdge.add(k);
}
const noValidFrom = relations.filter((r) => String(r.valid_from ?? "").trim() === "").length;
const badRelId = relations.filter((r) => !/^rel-[0-9a-f]{16}$/.test(String(r.rel_id ?? ""))).length;
const b7ok = relations.length >= 1 && emptyPred === 0 && dupEdges === 0 && noValidFrom === 0 && badRelId === 0;
push("B7", "关系边谓词开放集合且边去重", b7ok ? "PASS" : "FAIL",
  `relations=${relations.length}，谓词=${preds.join("、") || "无"}；空谓词 ${emptyPred}；活跃边重复 ${dupEdges}；valid_from 空 ${noValidFrom}；rel_id 非确定性格式 ${badRelId}`,
  "规格已改：谓词是开放集合（soul-person-ddl.ts:80-82），本条改判「谓词非空 + 三元组去重 + valid_from 必填 + rel_id 内容哈希格式」");
// B8 旧实现（2026-11-20 前）：`axisKeys.length === 6 ? "未验证" : "FAIL"` —— 只要库里有 6 个轴就
// 永远落到「未验证」，**结构上到不了 PASS**，等于这条从未被判过。规格（spec:157）要求的是：
// ①至少 2 轴相对 seed 变化 >0.05；②每次变化能在账本找到 action=drift 且带 protocol_version；
// ③Σ|state| ≤ 0.5（L1 预算不破）。三者全满足才 PASS，任何一条不满足即 FAIL（读到了数就不该说没测）。
// 轴名固定六条：axis_json 落库是**数组**（sqlite.ts 的 axisVectorToArray），Object.keys 只会得到
// ["0".."5"]，据此取 seed 全部落空到 0 —— 于是「Δ」其实是轴的绝对值本身。r7a5 的证伪实验：
// state 与 seed 逐字相同时，旧写法仍数出 4 轴变化并判 PASS。这里一律按 SOUL_AXES 索引取。
const AXES = ["warmth", "agency", "rigor", "openness", "stability", "boundary"];
const axisVec = traits[0] ? parse(traits[0].axis_json, null) : null;
const seedVec = traits[0] ? parse(traits[0].seed_state_json ?? traits[0].seed_json ?? "[]", null) : null;
/** 数组按 SOUL_AXES 索引取，对象按同名键取（两种形态历史上都出现过，避免任一种静默取 0）。 */
const axisPick = (vec, axis) => {
  if (Array.isArray(vec)) return Number(vec[AXES.indexOf(axis)] ?? 0) || 0;
  if (vec && typeof vec === "object") return Number(vec[axis] ?? 0) || 0;
  return 0;
};
const axisShapeOk = Array.isArray(axisVec) ? axisVec.length >= AXES.length : !!axisVec && typeof axisVec === "object";
const axisDeltas = AXES.map((k) => [k, Number((axisPick(axisVec, k) - axisPick(seedVec, k)).toFixed(4))]);
const movedAxes = axisDeltas.filter(([, d]) => Math.abs(d) > 0.05);
const l1State = AXES.reduce((s, k) => s + Math.abs(axisPick(axisVec, k)), 0);
const driftRows = ledger.filter((l) => l.action === "drift");
const driftWithProtocol = driftRows.filter((l) => String(l.protocol_version ?? "").trim() !== "").length;
// 账本缺 protocol_version 时只能算「漂移发生但不可归因」，按规格记为 FAIL（不是未验证：读数齐了）。
const b8ok = axisShapeOk && movedAxes.length >= 2 && driftWithProtocol >= 1 && l1State <= 0.5 + 1e-6;
push("B8", "特质 6 轴漂移有净票", b8ok ? "PASS" : "FAIL",
  `soul_trait_state 行=${traits.length}，axis 形态=${Array.isArray(axisVec) ? "数组" : typeof axisVec}，六轴 Δ=${axisDeltas.map(([k, d]) => k + ":" + d).join("、")}，变化>0.05 的轴=${movedAxes.length}（${movedAxes.map(([k, d]) => k + ":" + d).join("、") || "无"}），Σ|state|=${l1State.toFixed(4)}，账本 drift=${driftRows.length}（带 protocol_version ${driftWithProtocol}）`,
  b8ok ? "" : "规格 spec:157 要 ①≥2 轴 |Δ|>0.05 ②账本 drift 带 protocol_version ③Σ|state|≤0.5；本轮桩已接线判侧（soul-ft-stub.mjs makeTraitJudgeRunner），若仍不动先看 worker 的 traitSkipped 与 gate label_proposal_invalid");
// 表 soul_trait_label 用 status 区分种子/准入（没有 is_seed 列）；旧形态保留兼容。
const newLabels = labels.filter((l) =>
  typeof l.status === "string" ? l.status !== "seed" : l.is_seed === 0 || l.is_seed === "0" || l.seed === 0,
);
push("B9", "标签随经历生长", newLabels.length >= 1 ? "PASS" : "未验证", `soul_trait_label=${labels.length}，非种子 ${newLabels.length}`, "提案门槛：evidence_ids 去重≥3 且与 18 条种子余弦 <0.85（否则并入既有行，不新增）；桩 makeTraitJudgeRunner 提「先认再补」，实测最大余弦 0.724");
const promiseStates = promises.reduce((acc, p) => {
  const s = String(p.status ?? "");
  acc[s] = (acc[s] ?? 0) + 1;
  return acc;
}, {});
push("B10", "承诺三态齐全", (promiseStates.kept ?? 0) >= 2 && (promiseStates.broken ?? 0) >= 1 && (promiseStates.open ?? 0) >= 1 ? "PASS" : "未验证",
  `soul_promises 状态分布=${JSON.stringify(promiseStates)}`,
  // 旧文案「fixture 未含 6 条自我承诺场景（S10）」已过期：语料 S11 有三场（ft-s11-kept1/kept2/broken）。
  // 长不出来的原因是代码侧三级断链，均已修（2026-11-20）：①settlePromises 的 failAt 比错字段
  // （拿 ep.object 比 referent）；②episode 挖掘把 outcome 压成首句，丢「补上了」；③later 只按
  // referent 字面相等过滤，同会话证据看不见 + 「一点没动」无词表命中整条事件消失。
  "语料 S11 三场已齐（kept1/kept2/broken）；代码侧三级断链已修（见 docs V24-1/V24-2），本条应按新库读数复判");
const humanWithKey = human.filter((h) => String(parse(h.meta_json, {})?.person?.key ?? "") !== "").length;
const humanFromL1Loop = human.filter((h) => String(parse(h.meta_json, {})?.source ?? "") === "l1+model+episode").length;
push("B11", "单写者", human.length > 0 && humanWithKey === human.length && humanFromL1Loop === 0 ? "PASS" : "FAIL",
  `human 行 ${human.length}，带 person.key ${humanWithKey}，来源 l1+model+episode 的 ${humanFromL1Loop}`);
// B12 旧实现把「未验证」写死，等于这一条永远不看数据（A3 复投指出的判定缺失）。
// 现在按库读数判：只要有一条带 valid_to 的关闭边、且没有「status=ended 却没写 valid_to」的残行，
// 就算关闭写径真的跑通；一条都没有则仍是未验证（当前桩从不输出 op=outdated，属桩/语料缺口）。
const closedRelations = relations.filter((r) => String(r.valid_to ?? "") !== "").length;
const endedNoValidTo = relations.filter((r) => String(r.status ?? "active") === "ended" && String(r.valid_to ?? "") === "").length;
push("B12", "断联后失效", closedRelations >= 1 && endedNoValidTo === 0 ? "PASS" : relations.length > 0 ? "未验证" : "FAIL",
  `relations=${relations.length}，带 valid_to ${closedRelations}，status=ended 但无 valid_to ${endedNoValidTo}`,
  closedRelations === 0 ? "fixture 的 S9 断联人场景未触发关闭（桩从不输出 op=outdated）；关闭写径见 profile-distiller.ts:683-695 + sqlite.ts:5753" : "");

// ── C 注入层 ──
push("C1", "两段注入都有内容", identity.length > 0 && anchor.length > 0 ? "PASS" : "FAIL",
  `segments: identity=${identity.length} chars，anchor=${anchor.length} chars；card chars=${cardChars}`);
const firstLine = identity.split("\n")[0] ?? "";
const axisNameHit = /(严谨|好奇|亲和|α|tanh|权重|direction)/i.test(identity);
push("C2", "读法常量在最前", firstLine.includes("读法") && !axisNameHit ? "PASS" : "FAIL", `identity 首行：${firstLine.slice(0, 40)}`);
push("C3", "按人过滤 [冒烟]", "CITED", "src/core/soul/__tests__/card-persons.test.ts:83「persons:[A]：B 的行与无主行都消失，A 的身份/相处在场」与 src/core/soul/__tests__/card-persons.test.ts:98「persons:[]：不留任何人的档案行（无主行也不兜底）」；另 src/gateway/__tests__/soul-card-participants.test.ts 冒烟全绿");
push("C4", "未知会话不过滤", "CITED", "src/gateway/__tests__/soul-card-participants.test.ts:155「session 指向无 episode / persons_json 为空的会话：按「未知」处理，不过滤且不回显」（该文件 7 tests 全绿）");
push("C5", "红线永不裁剪", "CITED", "src/core/soul/__tests__/card-v13.test.ts:343「整卡 ≤2400、身份段 ≤1000、末尾锚 ≤460，超预算先丢最近的变化与生活」：12 条红线把整卡顶过 2400 后逐条核查红线仍在卡里（:437 断言整卡恰为预算上限：expect(sum).toBe(2400);）");
push("C6", "注入量回报对账", "CITED", "src/gateway/__tests__/soul-injection-stats-endpoint.test.ts:237「同会话 card.hash 与 sessionInit.hash 逐字相等（合成口径）→ pairStrategy=hash、textHashMatched 计入；生产应为 0」与同文件 :250 起的段行口径（proof 比「段行 cardHash vs 绑定行 card.hash」，不比召回 sessionInit.hash）；段级交付证据只认 persona-injection.jsonl section-read.hash vs /v3/soul/card identity/anchor.hash（不作为本矩阵 PASS 依据）");

// ── D 面板与读面 ──
push("D1", "人物列表", "CITED", `soul_person 行数见 final.rows；读面 src/gateway/__tests__/soul-persons-endpoint.test.ts:122「墓碑行（已合并）不进列表，但边的 subjName 仍能取到活着的那个名字」与 :154「fieldCount 只用现行 human 档案行；作废行、别的层、非档案来源都不算」`);
push("D2", "单人详情", "CITED", "src/gateway/__tests__/soul-person-endpoint.test.ts:161「200：信封 {ok:true,data} + 字段按 9 字段序 + 只留现行行 + 排除别人/别来源的行」");
push("D3", "关系图", "CITED", `现行边 ${relations.filter((r) => String(r.valid_to ?? "") === "").length} 条；读面 src/gateway/__tests__/soul-persons-endpoint.test.ts:172「只回现行边；度数按出入两端都算，并按度数降序排列」与 src/gateway/__tests__/soul-person-endpoint.test.ts:209「A6：out/in 双查，in 边 direction=in 且 counterpartKey 是对方」`);
push("D4", "空态与错误码", "CITED", "src/gateway/__tests__/soul-persons-endpoint.test.ts:116「store 未就绪 → 503（列表读不到时不假装空列表）」与 src/gateway/__tests__/soul-person-endpoint.test.ts:142「key 缺失或不像 person_key → 400 person_key_required」、:155「人不存在 → 404 person_not_found」、:149「store 未就绪 → 503 soul_person_unavailable」");

// ── E 时间与不变量 ──
const personaIds = persona.map((p) => String(p.item_id)).sort();
// A5r4：两库的重复率口径要同源，meta_json 必须一起取，否则 dupKey 在第二库上又退化成无 anchor。
const personaRows2 = db2 ? all(db2, "SELECT item_id, layer, state, weight, valid_to, text, meta_json FROM soul_persona") : null;
const personaIds2 = personaRows2 ? personaRows2.map((p) => String(p.item_id)).sort() : null;
const ledgerCount2 = db2 ? (one(db2, "SELECT COUNT(*) AS n FROM soul_ledger")?.n ?? -1) : null;
// r7a5 P2-5：spec:187 要求「行数与 itemId 集合**完全一致**」，旧实现只比集合 —— 集合相同而行数不同
// （重复行、删了又补）会判 PASS。这里把行数、逐行 state/weight/valid_to/text 也一并比。
const rowFingerprint = (rows) => rows.map((p) => [String(p.item_id), String(p.state ?? ""), String(p.weight ?? ""), String(p.valid_to ?? ""), String(p.text ?? "")].join("\u0001")).sort();
const e1IdOk = personaIds2 ? JSON.stringify(personaIds) === JSON.stringify(personaIds2) : false;
const e1CountOk = personaRows2 ? personaRows2.length === persona.length : false;
// 逐行指纹只算一次（旧写法在 filter 里重算整表，O(n²) 且把「行数不同」混进差异计数）。
const e1Fp1 = rowFingerprint(persona);
const e1Fp2 = personaRows2 ? rowFingerprint(personaRows2) : null;
const e1FieldDiff = e1Fp2 && e1CountOk ? e1Fp1.filter((x, i) => x !== e1Fp2[i]).length : null;
push("E1", "90 天回放可重放", personaIds2 ? (e1IdOk && e1CountOk && (e1FieldDiff ?? 0) === 0 ? "PASS" : "FAIL") : "未验证",
  personaIds2
    ? `两次回放：行数 ${persona.length} vs ${personaRows2.length}（一致=${e1CountOk}），itemId 集合一致=${e1IdOk}，逐行 state/weight/valid_to/text 差异行=${e1FieldDiff ?? "-"}，账本行数 ${ledger.length} vs ${ledgerCount2}`
    : "只跑了一次回放（传 --db2 可对比第二次）");
// R36（E2 复核）：规格要的是「滑出窗口后**仍然 active** 且带 valid_to」
//（docs/specs/2026-11-08-soul-fulltest-plan.md:188）。旧实现只看 state !== "active" 的行有没有
// valid_to，方向正好相反 —— 数据满足也永远读成「未验证」。划界用回放终点回退 windowDays
//（src/core/soul/types.ts:477 默认 7 天）；老化档位是 degradeAfterDays=30 / freezeAfterDays=90。
const WINDOW_DAYS = 7;
const lastDay = String(result.timeline?.at(-1)?.day ?? "").slice(0, 10);
const endMs = lastDay ? Date.parse(lastDay + "T23:59:59.000Z") : NaN;
const slidOut = Number.isFinite(endMs)
  ? persona.filter((p) => {
      const at = Date.parse(String(p.last_evidence_at ?? p.lastEvidenceAt ?? ""));
      return Number.isFinite(at) && at < endMs - WINDOW_DAYS * 86400e3;
    })
  : [];
const slidActive = slidOut.filter((p) => p.state === "active");
const slidActiveWithValidTo = slidActive.filter((p) => String(p.valid_to ?? "") !== "").length;
const frozenCount = persona.filter((p) => p.state === "frozen").length;
// r7a5 P2-4：旧判据是「存在性 ≥1」，弱于 spec:188 的逐行文义（滑出窗口的行都该 active + valid_to）。
// 但逐行照抄也不对：滑出 7 天窗口却只有 7-30 天龄的行，按老化分档本就该 active 且不必有 valid_to
//（types.ts:477-480 degradeAfterDays=30 / freezeAfterDays=90）。所以两段都测：
//   ① 存在性：至少一行「滑出窗口、仍 active、已被 valid_to 收口」→ 证明 consolidate 写径真的会保留 active；
//   ② 逐行上界：滑出且**已过 degradeAfterDays** 的行，不得停留成「active 且无 valid_to」（该降未降/该收未收）。
const DEGRADE_AFTER_DAYS = 30;
const slidAged = slidOut.filter((p) => {
  const at = Date.parse(String(p.last_evidence_at ?? p.lastEvidenceAt ?? ""));
  return Number.isFinite(at) && at < endMs - DEGRADE_AFTER_DAYS * 86400e3;
});
const agedViolations = slidAged.filter((p) => p.state === "active" && String(p.valid_to ?? "") === "");
const e2ok = Number.isFinite(endMs) && slidActiveWithValidTo >= 1 && frozenCount === 0 && agedViolations.length === 0;
push("E2", "滑出窗口不冻结", e2ok ? "PASS" : "FAIL",
  `滑出 ${slidOut.length} 行（截至 ${lastDay} 回退 ${WINDOW_DAYS} 天）：active ${slidActive.length}（其中带 valid_to ${slidActiveWithValidTo}）/ degraded ${slidOut.filter((p) => p.state === "degraded").length} / merged ${slidOut.filter((p) => p.state === "merged").length}；其中已过 ${DEGRADE_AFTER_DAYS} 天的 ${slidAged.length} 行，"仍 active 且无 valid_to" 违规 ${agedViolations.length} 行；全库 frozen=${frozenCount}`,
  agedViolations.length === 0
    ? "规格 E2 = 滑出窗口后仍 active 且带 valid_to（一个都不冻结）。带 valid_to 的 active 行由 consolidatePersona 写（persona.ts:215），不是 planLifecycle（persona.ts:265-293）；滑出未过 30 天的行仍 active 属正常老化分档"
    : "有行滑出窗口超过 degradeAfterDays(30) 仍停在 active 且没有 valid_to：老化分档与结论合并两条写径都没收口");
const frozen = persona.filter((p) => p.state === "frozen");
push("E3", "无永久冻结", frozen.length <= 2 ? "PASS" : "FAIL", `frozen=${frozen.length}`);
const alerts = ledger.filter((l) => l.action === "alert");
push("E4", "告警不刷屏", alerts.length <= 90 * 3 ? "PASS" : "FAIL", `ledger alert=${alerts.length}（上限 90×3=270）`, "6h 同码去重由 worker 告警抑制保证，未按窗口细分");
// admit 是「新建」，没有 before 文本；只要求 after_hash。其余变更动作必须成对。
const hashActions = new Set(["update", "degrade", "revive", "invalidate", "rollback", "drift", "consolidate"]);
const mutations = ledger.filter((l) => hashActions.has(String(l.action ?? "")) || String(l.action ?? "") === "admit");
const withHash = mutations.filter((l) =>
  String(l.after_hash ?? "") !== "" &&
  (String(l.action ?? "") === "admit" || String(l.before_hash ?? "") !== "")).length;
// P1-3（r7a5）：位移有三种来源——净票步长、入口 L1 归一、末尾 L1 等比缩放。只按 delta!==0 记账时，
// 「被缩放带着动」的轴在 soul_trait_state 里变了值，账本里却一行没有（r41 实测 warmth/stability）。
// 所以 E5 不只验 before/after 成对，还要验「每个真的动过的轴都有对应的 drift 行」。
const movedByState = movedAxes.map(([k]) => k);
const driftAxes = new Set(
  ledger
    .filter((l) => l.action === "drift" && String(l.item_id ?? "").startsWith("trait:"))
    .map((l) => String(l.item_id ?? "").slice("trait:".length)),
);
const missingAxisLedger = movedByState.filter((k) => !driftAxes.has(k));
const e5ok = mutations.length > 0 && withHash === mutations.length && missingAxisLedger.length === 0;
push("E5", "账本可追", e5ok ? "PASS" : "FAIL",
  `变更类 ledger=${mutations.length}，before/after_hash 成对 ${withHash}（全量 ledger=${ledger.length}，含 cadence/alert 等非变更行）；` +
    `动过的轴=${movedByState.join("、") || "无"}，其中缺 drift 账=${missingAxisLedger.join("、") || "无"}`,
  missingAxisLedger.length > 0 ? "有轴在 state 里变了值但账本没有对应 drift 行：先看 trait-drift 是否只按 delta 记账" : "");
push("E6", "生产 agent 未被污染", "CITED", `回放全程使用临时库 ${result.dbPath}，未连接生产库；生产侧快照版本在阶段3只读对账`);

// ── S1–S8 补充契约用例 ──
push("S1", "降级条目复现有测试", "CITED", "src/core/soul/__tests__/soul-worker.test.ts:894「A1 Round8：复现不带新证据时不刷 lastEvidenceAt（degraded 才能按 30/90 天正常老化）」");
push("S2", "事件史续命不占改写名额", "CITED", "src/core/soul/__tests__/soul-worker.test.ts:1104「S2：事件史续命不吃 maxUpdatedPerCycle 名额（上限压到 1 也照续）」：maxUpdatedPerCycle 压到 1、rewriter 恒返回空（候选一条不写、updated 恒 0），只要 degraded 条目有没见过的证据 id，续命仍发生（状态回 active、lastEvidenceAt 推进到新事件时间、账本记 update 且 reason 含「续命」），同时 rep.admitted=0 —— 证明续命不走 :993 的 cycle_cap 那条路");
push("S3", "无向量器时漂移只观测", "CITED", "src/core/soul/__tests__/soul-worker.test.ts:363「漂移：无向量器 → driftSkipped，且绝不伪造分数」：无向量器时只记 driftSkipped，不写状态迁移账本");
push("S4", "过期情绪不进卡与尾巴", "CITED", "src/core/soul/__tests__/card-service.test.ts:547「卡：过期即时情绪不进卡（A2）」与同文件 :505「通道 B：情绪强度归零/已过期，不再写「正在消退」（A2）」：卡与尾巴两侧同判据");
push("S5", "档案水位吃修订时间", "CITED", "src/core/person/__tests__/profile-distiller.test.ts:408「编辑/合并只刷 updated_time 也进候选；水位只推到读到的最新修订时间（A3）」");
push("S6", "关系 valid_from/valid_to 取证据时间", "CITED", "src/core/person/__tests__/profile-distiller.test.ts:740「新建边的 valid_from = 那条 L1 的时间，不是 tick 的 now；created_at 仍是本轮」与 :761「结束边的 valid_to 也取证据时间（不是 tick 的 now）」");
push("S7", "collective 收敛为 fail-closed", "CITED", "src/core/soul/__tests__/card-persons.test.ts:98「persons:[]：不留任何人的档案行（无主行也不兜底）」与 :83「persons:[A]：B 的行与无主行都消失，A 的身份/相处在场」；fail-closed 口径见 src/core/soul/card-service.ts 的 persons 注释（2026-11-18 收敛，本行不再引用具体行号）：按人过滤时无主行一律丢弃，不传 persons 时旧行照常渲染");
push("S8", "存量 valid_from 回填脚本", "CITED", "src/core/store/__tests__/soul-relation-validfrom-migration.test.ts:75「演练不写库；--apply 用最早证据时间回填并把过期的 valid_to 夹到 valid_from；重跑幂等」");

// A3r2：同对象活池上限的验收。撤回**不进账本**（它没改变任何人格条目），所以只能从 report 看；
// 另从库里区分两种「同 tick admit→invalidate」：存量事实被 cap 取代（设计内，要记账）
// 与本轮新长出即被当场撤回（bug，上限预检没挡住）。
const capsObj = result.caps ?? null;
const ledgerByItem = new Map();
for (const l of ledger) {
  const id = String(l.item_id ?? "");
  if (id === "") continue;
  if (!ledgerByItem.has(id)) ledgerByItem.set(id, []);
  ledgerByItem.get(id).push({ action: String(l.action ?? ""), at: String(l.at ?? "") });
}
let sameTickPairs = 0;
let newBornRevoked = 0;
for (const list of ledgerByItem.values()) {
  const sorted = [...list].sort((a, b) => a.at.localeCompare(b.at));
  sorted.forEach((row, idx) => {
    if (row.action !== "invalidate") return;
    const t = Date.parse(row.at);
    if (!Number.isFinite(t)) return;
    const touched = sorted.slice(0, idx).filter((p) => ["admit", "update", "revive"].includes(p.action) && Math.abs(Date.parse(p.at) - t) <= 2000);
    if (touched.length === 0) return;
    sameTickPairs += 1;
    if (sorted[0].action === "admit" && Math.abs(Date.parse(sorted[0].at) - t) <= 2000) newBornRevoked += 1;
  });
}
push("S9", "同对象上限不吞新事实", newBornRevoked === 0 ? "PASS" : "FAIL",
  `同 tick admit→invalidate 成对 ${sameTickPairs} 次（其中「本轮新生即被撤回」${newBornRevoked} 次）；report 撤回累计 historyCapped=${capsObj?.historyCapped ?? "-"} / reviveCapped=${capsObj?.reviveCapped ?? "-"}（${capsObj ? String(capsObj.ticksWithCap) + " 个 tick 触发" : "老 result 无该字段"}）`,
  newBornRevoked > 0
    ? "本轮新长出的条目在同一 tick 里被 cap 撤回：上限预检没挡住"
    : "同 tick 成对若是「存量事实被 cap 取代」属设计内（真实变更要记账）；只有「本轮新生即被撤回」才是 bug。撤回不进账本，故另看 historyCapped/reviveCapped");

// A3r2 第④条：重复率要当基线盯住。这里不加主观阈值（阈值需用户拍板），
// 只判「两次回放同口径的重复行数完全一致」——可复现的基线才配叫基线。
// A3r3 第⑤条：口径必须带 meta.person.key。
// 只按 (layer, 归一 text) 会把「同一个人的同名字段」算成一组重复——实测 8/45 里有一半是
// 两个不同 person 的 human 行文本恰好相同，那不是重复写，是两个人恰好都这么说。
const dupKey = (p) => {
  // A5r4（2026-11-23）：这里过去取 p.meta，而 soul_persona 的列名是 meta_json（SELECT * 不会给 meta），
  // 于是 anchor 恒空、dupKey 退化成「layer + 去空白全文」，与本段注释宣称的口径不一致，
  // 提交的代码跑不出矩阵上印的数（印 2 组 / 8 行，按代码复算是 0 组 / 0 行）。
  const meta = parse(p.meta_json ?? null, {});
  const person = meta.person ?? {};
  const anchor = String(person.key ?? meta.object ?? "");
  return String(p.layer ?? "") + "\u0000" + anchor + "\u0000" + String(p.text ?? "").replace(/\s+/gu, "");
};
const dupStats = (rowsIn) => {
  const m = new Map();
  for (const p of rowsIn) {
    const k = dupKey(p);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  const dupGroups = [...m.values()].filter((n) => n >= 2);
  return {
    total: rowsIn.length,
    groups: dupGroups.length,
    dupRows: dupGroups.reduce((s, n) => s + n, 0),
  };
};
// A3r5 第④条：单列 0/45 会被读成「写侧没有重复」，其实那是「键里带对象锚」换来的。
// 并行输出无锚点口径（layer + 归一 text），两列一起印：
// 锚点口径答「同一个人同一句话有没有写两遍」，无锚点口径答「不同人恰好说同样的话有多少」。
const dupKeyNoAnchor = (p) => String(p.layer ?? "") + "\u0000" + String(p.text ?? "").replace(/\s+/gu, "");
const dupStatsNoAnchor = (rowsIn) => {
  const m = new Map();
  for (const p of rowsIn) {
    const k = dupKeyNoAnchor(p);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  const groups = [...m.values()].filter((n) => n >= 2);
  return { total: rowsIn.length, groups: groups.length, dupRows: groups.reduce((s, n) => s + n, 0) };
};
const dup1 = dupStats(persona);
const dup2 = personaRows2 ? dupStats(personaRows2) : null;
const dupNoAnchor1 = dupStatsNoAnchor(persona);
const dupPct = (d) => (d.total === 0 ? "0" : ((d.dupRows / d.total) * 100).toFixed(1));
push("S10", "人格行重复率基线", dup2 ? (dup1.dupRows === dup2.dupRows && dup1.total === dup2.total ? "PASS" : "FAIL") : "未验证",
  `两次回放同口径：重复行 ${dup1.dupRows}/${dup1.total}（${dupPct(dup1)}%，重复组 ${dup1.groups}） vs ${dup2 ? `${dup2.dupRows}/${dup2.total}（${dupPct(dup2)}%）` : "-"}；无锚点口径 ${dupNoAnchor1.dupRows}/${dupNoAnchor1.total}（${dupNoAnchor1.groups} 组，A3r5：锚点口径对「同对象同语义措辞略变」天然免疫，这一列单独给）；口径 = layer + (meta.person.key ?? meta.object ?? "") + 去空白全文（A5r4：此前误取 p.meta，列名实为 meta_json，anchor 恒空）`,
  dup2
    ? "判据是「两次回放完全一致」而不是「低到某个阈值」——阈值本身要用户拍板，矩阵只钉可复现性"
    : "只跑了一次回放，无法比对重复率是否可复现");

// A3r3 第⑥条：账本里出现的每个 item_id 都该能在 persona 表里找到（或属于已知的
// 非人格前缀 trait:/cand:）。找不到就是「账本记了一条库里不存在的条目」，读者会以为
// 那条事实存在过。生产同口径已是 0，这条把它钉成可复跑的判据。
const personaIdSet = new Set(persona.map((p) => String(p.item_id ?? "")));
const NON_PERSONA_PREFIX = /^(?:trait:|cand:)/u;
const orphanLedgerIds = [...new Set(
  ledger
    .map((e) => String(e.item_id ?? ""))
    .filter((id) => id !== "" && !NON_PERSONA_PREFIX.test(id) && !personaIdSet.has(id)),
)];
push("S11", "账本不记库里不存在的条目", orphanLedgerIds.length === 0 ? "PASS" : "FAIL",
  `账本 item_id 去重后不在 persona 表里的 ${orphanLedgerIds.length} 个${orphanLedgerIds.length === 0 ? "" : "：" + orphanLedgerIds.slice(0, 5).join("、")}` + `；账本 ${ledger.length} 行 / persona ${persona.length} 行`,
  "口径：soul_ledger.item_id ⊆ soul_persona.item_id，允许 trait:/cand: 前缀（它们不是人格条目）");

// A1r4 第⑧条（2026-11-23）：卡自己的 warnings 里必须留着「哪一层有候选行却没进卡」的痕迹，
// 否则「这层被挡下」与「这层本来没内容」完全同形，读卡的人分不出是被过滤还是空。
// 这里判两件事：① 生活块首行该是「近况」这类现行事实（字段时效排生效）；② 每层都有自陈通道。
const lifeFirstLine = (() => {
  const m = /\n生活\n([^\n]+)/u.exec(identity);
  return m ? m[1] : "";
})();
const hasLifeFirst = lifeFirstLine.startsWith("你最近") || lifeFirstLine.startsWith("你经历过");
push("S12", "生活块首行是现行事实", hasLifeFirst ? "PASS" : (lifeFirstLine === "" ? "未验证" : "FAIL"),
  `生活块首行 =「${lifeFirstLine.slice(0, 60)}」；warnings=${warnings.slice(0, 120)}`,
  "A4r4 缺陷 A 的回归位：field 必须在进数组时就带上（旧实现把模板化后的句子再 splitField，恒 null → rank 恒 9 → 排序退化），否则九版卡的生活块都只剩「你经历过…／你说话…」");

// A1r4 第⑦条：层被静默丢弃必须留名（layerSuppressed / character_layer_starved / human_field_unmapped 三条通道）。
// A1r5（2026-11-23）：补两条同性质通道 —— life_field_overflow（生活块只收 2 行，按字段时效切掉的
// 那几行要点名）与 truncated:（块超上限丢行）。它们和 layer_suppressed 是一回事：丢了必须留名。
const SUPPRESSION_CHANNELS = [
  "layer_suppressed",
  "character_layer_starved",
  "human_field_unmapped",
  "redlines_empty",
  "life_field_overflow",
  "truncated:",
];
const suppressionTraces = SUPPRESSION_CHANNELS.filter((k) => warnings.includes(k));
// A5r5（2026-11-23）：这一条过去写死 "PASS"，只验「通道名存在」，不验是否触发 —— 是 28 条 PASS 里
// 唯一一条无条件通过项，把真实通过率虚抬一档。改成三分支：
//   有自陈通道 → PASS（丢弃被点名）
//   warnings 里出现丢弃类前缀却没有通道 → FAIL（丢了但没说）
//   本次回放根本没发生丢弃（既没通道也没丢弃前缀）→ 未验证（没有可判的对象）
const droppedSomething = /(?:truncated:|block_omitted:|layer_suppressed|character_layer_starved|human_field_unmapped|redlines_empty|life_field_overflow)/u.test(
  warnings,
);
const s13Verdict = suppressionTraces.length > 0 ? "PASS" : droppedSomething ? "FAIL" : "未验证";
push("S13", "层与字段的丢弃都留名", s13Verdict,
  `warnings 里出现自陈通道：${suppressionTraces.join("、") || "无"}；是否发生丢弃=${droppedSomething ? "是" : "否"}；warnings=${warnings.slice(0, 160)}`,
  "丢弃通道：layer_suppressed（整层没进卡）/ character_layer_starved（性格块某层被挤没）/ human_field_unmapped（档案字段无模板）/ redlines_empty（声明层没给红线）/ life_field_overflow（生活块切掉的行）/ truncated:（块超上限丢行）");
// A3r4 第⑤条（2026-11-23）：state 已经是 degraded，就该有一条 action='degrade' 的账本行。
// 只写 drift、reason 里却写「实际 degraded」是修复前的存量形态（生产 21 条活行全部如此）：
// 读者查账本看不到「谁把它降级了」，只能靠 reason 的自由文本反推。这条把欠账钉成可复跑判据：
// 回放库必须为 0，生产侧同口径查询另行给出（矩阵不连生产库）。
const degradedItems = persona.filter((p) => String(p.state ?? "") === "degraded");
const degradeLedgerIds = new Set(
  ledger.filter((e) => String(e.action ?? "") === "degrade").map((e) => String(e.item_id ?? "")),
);
const degradedUnlogged = degradedItems
  .map((p) => String(p.item_id ?? ""))
  .filter((id) => id !== "" && !degradeLedgerIds.has(id));
push("S14", "降级过的条目账本里有 degrade 行", degradedUnlogged.length === 0 ? "PASS" : "FAIL",
  `state=degraded 的 ${degradedItems.length} 条里，没有 degrade 账本行的 ${degradedUnlogged.length} 条${degradedUnlogged.length === 0 ? "" : "：" + degradedUnlogged.slice(0, 5).join("、")}；degrade 账本行 ${degradeLedgerIds.size} 个 item_id / 账本 ${ledger.length} 行`,
  "口径：persona.state='degraded' ⇒ 账本里有该 item 的 action='degrade' 行。修复前只写 drift（生产 21 条存量全是这种），reason 里写「实际 degraded」不算账");

// A5（F4 续）：CITED 不能只是「有人写过这个测试」的传言。
// 旧实现把引用串直接 push 进去、从不校验：行号可以漂（B4 曾指向 :326，真实测试在 :453）、
// 测试标题可以不存在、文件可以早就改名 —— 读者无法区分「有据」与「凭印象写的」。
// 这里对每条 CITED 做机器校验：① 引用的 src/...ts 必须存在；② 引号里「…」的测试标题必须在
// 被引用文件里出现；③ :NNN 行号必须在文件行数内且该行确实提到该测试（或文件足够短、行号命中段落）。
// 校验不过就降级成 FAIL 并把原因写进备注 —— 「引用对不上」本来就不该继续算静态证据。
const SRC_ROOT = path.join(REPO_ROOT, "MemoryCore");
const srcTextCache = new Map();
const readSrcText = (rel) => {
  if (srcTextCache.has(rel)) return srcTextCache.get(rel);
  let text = null;
  try {
    text = fs.readFileSync(path.join(SRC_ROOT, rel), "utf8");
  } catch {
    text = null;
  }
  srcTextCache.set(rel, text);
  return text;
};
const verifyCitation = (evidence) => {
  const ev = String(evidence);
  const problems = [];
  const files = [...new Set([...ev.matchAll(/src\/[\w./-]+\.ts/g)].map((m) => m[0]))];
  // 没有文件引用时，只接受「回放隔离」这类可当场判定的事实断言。
  if (files.length === 0) {
    if (/未连接生产库|临时库/.test(ev)) {
      const prod = path.resolve("D:/TDB/data/vectors.db");
      if (path.resolve(String(result.dbPath)) === prod) problems.push("回放库就是生产库");
      return problems;
    }
    problems.push("没有可校验的源码引用");
    return problems;
  }
  // A5r3-1：行号收集改为「顺序扫描 + 文件上下文」。旧实现只认紧跟在完整文件名后的 :NNN，
  // 于是 `:711「…」：:720 断言…；另 :725「…」、:740「…」` 里后三个裸行号从未被校验，
  // 而它们恰恰最容易写错（挪一行就差一个）。新口径记住最近出现的文件，其后 80 字符内的裸 :NNN 归它。
  const lineRefs = [];
  const tokenRe = /(src\/[\w./-]+\.ts)|((?::\d+)+)/g;
  let currentRel = null;
  let lastEnd = 0;
  for (const m of ev.matchAll(tokenRe)) {
    const idx = m.index ?? 0;
    if (m[1]) {
      currentRel = m[1];
      lastEnd = idx + m[1].length;
      continue;
    }
    if (currentRel === null || idx - lastEnd > 80) continue;
    const text = readSrcText(currentRel);
    if (text === null) continue;
    const srcLines = text.split("\n");
    for (const n of m[2].split(":").filter((s) => s !== "")) {
      const line = Number(n);
      if (!Number.isFinite(line) || line < 1 || line > srcLines.length) {
        problems.push(currentRel + ":" + n + " 超出文件行数 " + String(srcLines.length));
        continue;
      }
      lineRefs.push({ rel: currentRel, line, text: srcLines[line - 1] ?? "" });
    }
    lastEnd = idx + m[2].length;
  }
  for (const rel of files) {
    if (readSrcText(rel) === null) problems.push(rel + " 不存在");
  }
  // A5r3-2：标题与行号改成一对一。旧口径是「任意一条引用行含任意一条标题」就算过 —— 一条证据
  // 写两个标题、只写对其中一个也能通过；标题自身带「」时正则还会在嵌套处截断，误判成引用错。
  // 新口径反过来说话：逐条引用行问「这一行的测试名，在这条证据里逐字出现过吗」。
  const norm = (s) => String(s).replace(/[「」“”"]/gu, "").replace(/\s+/gu, "");
  const evNorm = norm(ev);
  const itTitleOf = (line) => {
    const m = /(?:it|test)\("([^"]{4,})"/u.exec(line);
    return m ? m[1] : null;
  };
  for (const ref of lineRefs) {
    const title = itTitleOf(ref.text);
    if (title !== null) {
      if (!evNorm.includes(norm(title))) {
        problems.push(ref.rel + ":" + String(ref.line) + " 的测试名没出现在证据里（" + title.slice(0, 40) + "）");
      }
      continue;
    }
    const lineNorm = norm(String(ref.text).replace(/^\s*(?:\/\/|\*|\/\*)\s*/u, ""));
    if (lineNorm.length < 10) continue;
    if (!evNorm.includes(lineNorm)) {
      problems.push(ref.rel + ":" + String(ref.line) + " 不是测试定义行，其原文也没出现在证据里（" + lineNorm.slice(0, 40) + "）");
    }
  }
  if (lineRefs.length === 0) problems.push("整条证据没有任何 :NNN 行号，无法校验（只能算传言）");
  return problems;
};
let citedChecked = 0;
let citedBad = 0;
for (const row of rows) {
  if (row.status !== "CITED") continue;
  citedChecked += 1;
  const problems = verifyCitation(row.evidence);
  if (problems.length === 0) continue;
  citedBad += 1;
  row.status = "FAIL";
  row.note = ("引用不可校验：" + problems.join("；") + "（" + (row.note || "原为 CITED") + "）").slice(0, 400);
}

const summary = rows.reduce((acc, r) => {
  acc[r.status] = (acc[r.status] ?? 0) + 1;
  return acc;
}, {});
summary.citedChecked = citedChecked;
summary.citedBad = citedBad;
const report = {
  generatedAt: new Date().toISOString(),
  cwd: process.cwd(),
  freshness,
  resultPath,
  dbPath: result.dbPath,
  db2Path: db2Path || null,
  caseCount: rows.length,
  summary,
  rows,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
// A5（F4）：判定表必须先自报口径，再列行 —— 否则读者拿到的是一张没有汇总、没有图例、
// 也看不出「哪些根本没测」的长表（旧版正是这样，grep 汇总/合计/结论 全 0 命中）。
const uncollected = rows.filter((r) => r.status === "未验证");
const header = [
  `# ${rows.length} 用例矩阵`,
  "",
  "- 生成时间：" + report.generatedAt,
  "- 回放结果：" + resultPath + "（mtime " + freshness.resultMtime + "）",
  "- 回放库：" + String(result.dbPath),
  "- 对照库（E1）：" + (db2Path || "未提供"),
  "- 覆盖代码基线：MemoryCore/src/core/soul、MemoryCore/src/core/store、MemoryCore/src/gateway、dsh-plugin/src 最新 mtime " + freshness.srcNewest + "（结果不早于它）",
  "- 运行面（A5r3）：dsh-plugin src 最新 " + runtime.pluginSrcNewest + "；dist 最新 " + runtime.pluginDistNewest +
    (runtime.distStale ? "（**dist 旧于 src，宿主加载的是旧包**）" : "（不旧于 src）") +
    "；已部署副本 " + (runtime.deployed.length === 0 ? "未找到" : runtime.deployed.map((d) => d.profile + " " + d.newest).join("、")) +
    (runtime.deployStale ? "（**部署副本旧于 src**）" : ""),
  "",
  "## 判定汇总",
  "",
  "| 判定 | 条数 |",
  "| --- | --- |",
  "| PASS | " + String(summary.PASS ?? 0) + " |",
  "| FAIL | " + String(summary.FAIL ?? 0) + " |",
  "| CITED | " + String(summary.CITED ?? 0) + " |",
  "| 未验证 | " + String(summary["未验证"] ?? 0) + " |",
  "| 合计 | " + String(rows.length) + " |",
  "",
  "## 判定口径（务必先读）",
  "",
  "- **PASS**：从本轮回放库/回放结果真读出来的读数满足判据。可复算，删掉源码测试也不会变。",
  "- **FAIL**：真读出来但不满足判据，或缺必要条件。",
  "- **CITED**：只有单元测试/源码里有证据，**没有**从回放库读数。它不算 PASS —— 删掉被引用的用例，这一行不会变红，所以它只说明「有人写过这个测试」，不说明「本轮回放里成立」。",
  "- **未验证**：缺场景或需要生产/HTTP，本轮没跑到。**绝不写成通过**。",
  "",
  "## 未验证清单（" + String(uncollected.length) + " 条）",
  "",
  uncollected.length === 0
    ? "无。"
    : uncollected.map((r) => "- " + r.id + " " + r.title + "：" + (r.note || r.evidence)).join("\n"),
  "",
  "## 逐条读数",
  "",
].join("\n");
const md = [header, "| 用例 | 判据 | 判定 | 证据 | 备注 |", "| --- | --- | --- | --- | --- |"]
  .concat(rows.map((r) => `| ${r.id} | ${r.title} | ${r.status} | ${String(r.evidence).replace(/\|/g, "/")} | ${String(r.note).replace(/\|/g, "/")} |`))
  .join("\n");
fs.writeFileSync(outPath.replace(/\.json$/, ".md"), md + "\n");

// A5r2：同目录并存九套矩阵、没有唯一指针，读者不知道该信哪一份（r49 说 CITED 19、
// r50 说 FAIL 5、r51 说 CITED 18，三份同时可读）。生成新矩阵的同时把旧的挪进
// superseded/ 子目录：文件仍在（可追溯），但不会再被误当成当前结论。
const outDir = path.dirname(outPath);
const mine = new Set([
  path.basename(outPath),
  path.basename(outPath.replace(/\.json$/, ".md")),
]);
const archiveDir = path.join(outDir, "superseded");
let archived = 0;
try {
  for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/matrix.*\.(json|md)$/u.test(entry.name)) continue;
    if (mine.has(entry.name)) continue;
    fs.mkdirSync(archiveDir, { recursive: true });
    fs.renameSync(path.join(outDir, entry.name), path.join(archiveDir, entry.name));
    archived += 1;
  }
  if (archived > 0) console.log(`  旧矩阵已归档 ${archived} 个文件 → ${archiveDir}（只留当前一份可直接读）`);
} catch (err) {
  console.log("  旧矩阵归档失败（不影响本次产物）：" + (err instanceof Error ? err.message : String(err)));
}
console.log(`${rows.length} 用例矩阵：${rows.length} 条 → ${JSON.stringify(summary)}`);
// CITED = 只在单元测试里有证据、没从回放库读数（删掉被引用用例矩阵不会变红）。不算 PASS，单列。
console.log(`  静态引用（CITED，非回放证据）：${summary.CITED ?? 0} 条`);
for (const r of rows.filter((x) => x.status === "FAIL" || x.status === "未验证")) console.log(`  ${r.status} ${r.id} ${r.title} :: ${r.note || r.evidence}`);