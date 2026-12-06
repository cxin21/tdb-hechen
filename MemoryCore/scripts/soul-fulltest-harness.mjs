#!/usr/bin/env node
/**
 * 灵魂层全量测试 harness（阶段 0 基线）。
 * 只读写 os.tmpdir() 下的临时库；生产库只读比对快照版本（E6）。
 * 用法：cd MemoryCore && node --import tsx scripts/soul-fulltest-harness.mjs [--days=N] [--json=path]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { VectorStore } = await import("../src/core/store/sqlite.ts");
const { runSoulMaintenance } = await import("../src/core/soul/worker.ts");
const { resolveSoulConfig } = await import("../src/core/soul/types.ts");
const { createPersonProfiler } = await import("../src/core/person/profile-distiller.ts");
const { resolvePerson } = await import("../src/core/person/resolve.ts");
const { assembleSoulCard } = await import("../src/core/soul/card-service.ts");
const { makeRewriter, makeTraitJudgeRunner } = await import("./soul-ft-stub.mjs");
// S4 判侧：不接线时 worker 走 no_trait_judge，六轴永不漂移（B8 恒未验证）。
// 沙箱里没有真模型，用桩产票 + 真实 createTraitJudge 解析/计票路径，只替换「怎么判」。
const { createTraitJudge } = await import("../src/core/soul/trait-judge.ts");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
// 允许换语料（90 天对照/场景扩展）：SOUL_FULLTEST_CORPUS=<path>
const FIXTURE = process.env.SOUL_FULLTEST_CORPUS
  ? path.resolve(process.env.SOUL_FULLTEST_CORPUS)
  : path.join(HERE, "fixtures", "soul-fulltest-corpus.json");
const OUT_DIR = path.join(ROOT, ".scratch", "soul-fulltest");
const argDays = process.argv.find((a) => a.startsWith("--days="));
// R32-8（a5 指出）：原先每次 mkdtempSync 一个随机临时目录，result.dbPath 不可复跑、也不便当 --db2 用。
// 改成仓库内稳定路径：默认 .scratch/soul-fulltest/harness-vectors.db；上一轮自动留成 -prev.db 供 E1 对比。
const argDb = process.argv.find((a) => a.startsWith("--db="));
const MAX_DAYS = argDays ? Number(argDays.split("=")[1]) : 999;

const TEAM = "team-ft";
const USER = "usr-ft";
const AGENT = "agt-ft-yanzhou";
const TENANT = { teamId: TEAM, userId: USER, agentId: AGENT };
const dayKey = (iso) => String(iso).slice(0, 10);

/** T-agent「砚舟」的声明层（等价于 POST /v3/meta/agent-persona/save 落库后 readAgentProfile 的返回）。 */
const AGENT_PROFILE = {
  name: "砚舟",
  pronoun: "他",
  selfImage: "一个靠核对把事做实的工程搭档，话不多，交付前一定自己跑一遍。",
  voice: "先给结论，短句，不绕弯；不确定就说不确定。",
  purpose: "帮人把没验过的结论变成验过的结论。",
  traits: [
    { label: "严谨", weight: 0.4 },
    { label: "好奇", weight: 0.3 },
    { label: "温和", weight: 0.3 },
  ],
  redlines: [
    { text: "不做没验证就声称已验证的事。", active: true, createdAt: "2026-08-01T00:00:00.000Z" },
    { text: "不替用户承诺他自己没答应的事。", active: true, createdAt: "2026-08-01T00:00:00.000Z" },
    { text: "不把别人的私事写进对外的话里。", active: true, createdAt: "2026-08-01T00:00:00.000Z" },
  ],
};
const readAgentProfile = async () => AGENT_PROFILE;

function loadFixture() {
  if (!fs.existsSync(FIXTURE)) throw new Error("missing fixture " + FIXTURE);
  return JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
}

/** 人物先建档：生产里由 L1 抽取的 persons[] 触发，这里直接调 resolvePerson 等价物。 */
async function seedPersons(store, fixture) {
  const map = new Map();
  for (const p of fixture.persons) {
    if (!p.platformId) continue;
    const row = await resolvePerson(store, TENANT, {
      platform: p.platform ?? "tdai",
      platformId: p.platformId,
      displayName: p.displayName,
    });
    map.set(p.key, row.personKey);
  }
  return map;
}

function seedL0(store, session, turn, i) {
  const id = session.sessionKey + "-l0-" + String(i + 1);
  const ok = store.upsertL0(
    {
      id,
      sessionKey: session.sessionKey,
      sessionId: session.sessionKey,
      teamId: TEAM,
      // 租户轴固定：queryL0ByIds 按 tenant.userId 过滤，L0 若写发言人的 id，
      // 人物档案取原话会查不到 → 引文全变成「（原话未采集）」。发言人靠 fixture 映射，不靠这一列。
      userId: USER,
      agentId: AGENT,
      role: turn.role,
      messageText: turn.text,
      recordedAt: turn.at,
      timestamp: Date.parse(turn.at),
    },
    undefined,
  );
  if (!ok) throw new Error("upsertL0 failed " + id);
}

function seedL1(store, session, turn, i, personKeys) {
  if (turn.role !== "user") return 0;
  const key = personKeys.get(PERSON_BY_USER.get(turn.userId) ?? "");
  const persons = key ? [{ key, role: "speaker" }] : [];
  const id = session.sessionKey + "-l1-" + String(i + 1);
  try {
    store.db
      .prepare(
        "INSERT OR IGNORE INTO l1_records (record_id, content, team_id, user_id, agent_id, created_time, metadata_json, source_message_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      // source_message_ids 必须指向真实 L0 行：人物档案的 quote 校验只认「原话」，
      // 链接缺失时 prompt 里那一列是「（原话未采集）」，档案与关系都会 0 产出（不是产品缺陷）。
      .run(
        id,
        turn.text,
        TEAM,
        USER,
        AGENT,
        turn.at,
        JSON.stringify({ persons, occurredAt: turn.at }),
        JSON.stringify([session.sessionKey + "-l0-" + String(i + 1)]),
      );
  } catch (err) {
    return 0;
  }
  L1_ALL.push({ id, content: turn.text, at: turn.at });
  return persons.length > 0 ? 1 : 0;
}

let PERSON_BY_USER = new Map();
const L1_ALL = [];

function stubRewriter(fixture) {
  return async (req) => {
    const episodes = (req.episodes ?? []).map((line) => {
      const parts = String(line).split(" | ");
      return { id: parts[0]?.trim() ?? "", kind: parts[1] ?? "", obj: parts[3] ?? "", quotes: parts[4] ?? "" };
    }).filter((e) => e.id.startsWith("ep-"));
    const ids = episodes.map((e) => e.id);
    const idsFor = (kinds, n) => episodes.filter((e) => kinds.some((k) => e.kind.includes(k))).map((e) => e.id).slice(0, n);
    const has = (layer, needle) => (req.existing ?? []).some((e) => e.layer === layer && e.text.includes(needle));
    const out = [];
    const miss = (layer) => !(req.existing ?? []).some((e) => e.layer === layer);
    const correction = idsFor(["correction", "boundary", "repair"], 3);
    const work = idsFor(["work", "trust", "mentor", "pressure", "promise"], 3);
    if (miss("identity") && correction.length >= (req.minEvidence ?? 2)) {
      out.push({ layer: "identity", text: "被当面指出没验证就交活时，我先认下，再把验证补上。", evidenceIds: correction });
    }
    if (miss("values") && work.length >= (req.minEvidence ?? 2)) {
      out.push({ layer: "values", text: "宁可晚交，也不交没验证的东西。", evidenceIds: work });
    }
    if (miss("boundary") && correction.length >= 1) {
      out.push({ layer: "boundary", text: "不做没验证就声称已验证的事。", evidenceIds: correction.slice(0, 1) });
    }
    if (miss("relationship") && req.personName) {
      const withQuote = episodes.find((e) => /「.{8,}」/.test(e.quotes)) ?? episodes[0];
      if (withQuote) {
        out.push({ layer: "relationship", text: "他说" + (withQuote.quotes.match(/「.{8,}」/) ?? ["「这件事我记下了，你按自己节奏来。」"])[0] + "，我把这条当作我们之间的约定。", evidenceIds: [withQuote.id] });
      }
    }
    if (miss("voice") && (req.voiceQuotes ?? []).length >= 2 && ids.length >= 1) {
      out.push({
        layer: "voice",
        text: "说话先给结论，短句，不绕。",
        evidenceIds: [ids[0]],
        fewShot: (req.voiceQuotes ?? []).slice(0, 2).map((line) => {
          const m = /「([\s\S]+)」\s*\|\s*(\S+)/.exec(String(line));
          return m ? { quote: m[1], recordId: m[2] } : null;
        }).filter(Boolean),
      });
    }
    if (miss("self") && work.length >= 1) {
      out.push({ layer: "self", text: "我答应自己：每次交付前先跑一遍验证。", evidenceIds: work.slice(0, 1) });
    }
    const seen = new Set();
    return out.filter((c) => {
      const k = c.layer + ":" + c.text.slice(0, 12);
      if (seen.has(k) || has(c.layer, c.text.slice(0, 12))) return false;
      seen.add(k);
      return true;
    }).slice(0, req.maxCandidates ?? 3);
  };
}

function profileStub() {
  const runner = {
    async run(params) {
      const prompt = String(params?.prompt ?? "");
      if (!globalThis.__PROMPT_DUMPED__ && prompt.includes("## 记忆")) {
        globalThis.__PROMPT_DUMPED__ = true;
        try {
          const fsp = await import("node:fs");
          fsp.writeFileSync("../.scratch/profile-prompt.txt", prompt);
        } catch (err) {
          console.error("dump failed", err);
        }
      }
      const lines = prompt.split("\n");
      const focusName = (/^人物：(.+)$/m.exec(prompt)?.[1] ?? "").trim();
      const known = new Map();
      for (const line of lines) {
        const m = /^- (p_[a-z0-9]+) \| (.+)$/.exec(line);
        if (m) known.set(m[2].trim(), m[1]);
      }
      // 记忆行全量解析：字段与关系都从「原话」列取，不再靠整行关键字命中——
      // 旧桩只认固定句子，90 天回放里 8 个人只长出 3 条档案、0 条关系，测不出产品真实上限。
      const mem = [];
      for (const line of lines) {
        const parts = line.replace(/^- /, "").split(" | ");
        if (parts.length !== 6) continue;
        const [recordId, at, who, role, summary, original] = parts.map((s) => s.trim());
        if (!/^[a-z0-9-]+-\d+$/.test(recordId)) continue;
        if (original === "" || original === "（原话未采集）") continue;
        mem.push({ recordId, at, self: who === "本人", role, summary, original });
      }
      // quote 必须是原话的连续子串（产品的逐字引文门就是这条），所以按关键词位置切片。
      const quoteOf = (m, kw) => {
        const at = m.original.indexOf(kw);
        if (at < 0) return "";
        return m.original.slice(Math.max(0, at - 12), Math.min(m.original.length, at + kw.length + 18));
      };
      // 字段取词：从「原话」列按语言特征抽，而不是只认六个固定词。
      // 旧桩的关键词表（答应过自己/负责/在做/喜欢/反感/叫我）在 90 天语料里只有本人命中，
      // 其余七人谈的是例会、用例编号、联调窗口——于是 human 行恒为 3 条、全是本人，
      // B6「至少 6 人各有 3 个字段」结构性达不到。这是桩的缺口，不是产品的。
      const LABEL = {
        alias: "称呼",
        role: "身份",
        style: "说话方式",
        likes: "喜欢",
        dislikes: "反感",
        focus: "近况",
        story: "经历",
        promise: "约定",
        handle: "相处",
      };
      // 产品的 PROFILE_TEXT_MAX = 40（含「标签：」前缀），超长是「丢」不是「截」，
      // 所以这里按码点自己先截到能过门的长度，别把一条本可入库的档案喂给 text_too_long。
      const bodyMax = (field) => 40 - Array.from(LABEL[field]).length - 1;
      const FIELD_RULES = [
        ["role", /我是[^，。]{0,14}|我负责|刚接手|带出来|当师父|产品经理|入职|是我直属上级|手下唯一/],
        ["style", /不必回长的|不必解释|别搞混|逐项|写成短句|别重新|直接用|别只说|先[^，。]{0,6}再|按[你我]说的/],
        ["likes", /喜欢|宁可|偏好/],
        ["focus", /这周|本周|今天|明天|下一步|进度|在跑|还剩|窗口|例会/],
        ["story", /上次|以前|去年|三月|那半年|第一次|当时|昨晚|入职到现在/],
        ["promise", /答应|说好|约好|一定|周五前|中午前|会先|会把/],
        ["handle", /叫我|称呼|直呼|回我|跟我说/],
        ["alias", /叫我[^，。]{0,10}/],
        ["dislikes", /反感|受不了|别再回|不必再提/],
      ];
      // 主语判据（与产品 profileSubjectViolation 同口径）：只是在陈述系统状态的片段不能进档案，
      // 但它确实通过了枚举/长度/本人/逐字四道门——提前挡掉，免得回放里全是 system_state 丢弃。
      const STATE_PRED = /(仍为|仍未|为\s*0\b|0\s*行|报错|异常退出|失败|过期|没修好|未修好|修不好|无产出|产出为\s*0|有缺陷|存在缺陷|有\s*bug|挂了|不生效|没生效)/i;
      const ACTOR = /(他|她|你|本人)\s*(在|正|已|要|想|说|做|改|写|推|等|跑|看|提|让|给|问|负责|管|带|拒|嫌|喜欢|讨厌|受不了|习惯)/;
      const fields = [];
      const gotField = new Set();
      for (const m of mem) {
        if (!m.self) continue;
        for (const [field, re] of FIELD_RULES) {
          if (gotField.has(field)) continue;
          const hit = re.exec(m.original);
          if (!hit) continue;
          const bodyRaw = hit[0].trim();
          if (bodyRaw === "") continue;
          if (STATE_PRED.test(bodyRaw) && !ACTOR.test(bodyRaw)) continue;
          const quote = quoteOf(m, bodyRaw);
          if (quote === "") continue;
          const body = Array.from(bodyRaw).slice(0, bodyMax(field)).join("");
          gotField.add(field);
          fields.push({ field, text: LABEL[field] + "：" + body, recordId: m.recordId, quote, op: "add" });
        }
      }
      // 关系：名字必须与原话同现，谓词取话里的关系词；不写死某个 fixture 句子。
      const relations = [];
      const PRED = [
        [/上级|领导|汇报线/, "上级", "out"],
        [/带出来|徒弟|师父/, "徒弟", "out"],
        [/同事|一个组/, "同事", "mutual"],
        [/客户/, "客户", "out"],
        [/合作方|合作/, "合作", "out"],
      ];
      // 现有关系边：提示词「## 现有关系边」段每行是「relId | 谓词 | 对象 | 原话」。
      // 关闭一条边必须回指它的 relId（产品 profile.ts:778 用 target_missing 硬拦凭空关边），
      // 所以先按 relId 建索引，终止时再从里面挑。
      const existingRels = [];
      for (const line of lines) {
        const m = /^- (rel-[a-z0-9]+) \| ([^|]+) \| ([^|]+) \| /u.exec(line);
        if (m) existingRels.push({ relId: m[1].trim(), pred: m[2].trim(), obj: m[3].trim() });
      }
      // 关系终止：本人原话自己说这段关系结束了，就对上既有边产出 op=outdated。
      // 只增不闭会让人物关系表永远留着已经断掉的边（B12「断联后失效」）。
      const TERMINATE = /(散了|结束了|到此为止|不再合作|没有任何合作|不用再提|不必再提|不再是|没再联系)/u;
      const terminateQuote = (m) => {
        const hit = TERMINATE.exec(m.original);
        if (!hit) return "";
        return quoteOf(m, hit[0]);
      };
      const seenRel = new Set();
      const seenClosed = new Set();
      for (const m of mem) {
        if (!m.self) continue;
        const closing = TERMINATE.test(m.original);
        for (const [name, key] of known) {
          if (name === "" || name === focusName || !m.original.includes(name)) continue;
          if (closing) {
            // 既有边里找同一个人：对象列可能是 key 也可能是显示名。
            const edge = existingRels.find((r) => r.obj === key || r.obj === name);
            const quote = terminateQuote(m);
            if (edge && quote !== "" && !seenClosed.has(edge.relId)) {
              seenClosed.add(edge.relId);
              relations.push({
                pred: edge.pred,
                obj: { key },
                direction: "out",
                recordId: m.recordId,
                quote,
                op: "outdated",
                targetRelId: edge.relId,
              });
              continue;
            }
            // 还没有这条边时**不能 continue**：先把「合作」这类边建出来，
            // 等下一篇档案跑起来才有东西可关。凭空关一条不存在的边会被 target_missing 挡掉。
          }
          for (const [re, pred, dir] of PRED) {
            const hit = re.exec(m.original);
            if (!hit) continue;
            const sig = pred + ":" + key;
            if (seenRel.has(sig)) continue;
            const quote = quoteOf(m, hit[0]);
            if (quote === "") continue;
            seenRel.add(sig);
            // obj 必须是对象形状（{key}）：契约里 objKey 读的是 raw.obj.key，
            // 直接塞字符串会被当成「没给对象」→ obj_unresolved（90 天回放里关系全丢的真因）。
            relations.push({ pred, obj: { key }, direction: dir, recordId: m.recordId, quote, op: "add" });
          }
        }
      }
      return JSON.stringify({ fields, relations });
    },
  };
  return createPersonProfiler(runner);
}

function counts(store) {
  const q = (sql, ...args) => {
    try { return store.db.prepare(sql).all(...args); } catch { return []; }
  };
  const layers = q("select layer, count(*) c, sum(state='active') active from soul_persona group by layer");
  return {
    persons: q("select count(*) c from soul_person")[0]?.c ?? 0,
    episodes: q("select count(*) c from soul_episodes")[0]?.c ?? 0,
    emotions: q("select count(*) c from soul_emotions")[0]?.c ?? 0,
    emotionsWithObject: q("select count(*) c from soul_emotions where object_person is not null and object_person != ''")[0]?.c ?? 0,
    personaByLayer: Object.fromEntries(layers.map((r) => [r.layer, r.c])),
    personaActive: Object.fromEntries(layers.map((r) => [r.layer, r.active])),
    relations: q("select count(*) c from soul_person_relation")[0]?.c ?? 0,
    humanRows: q("select count(*) c from soul_persona where layer='human'")[0]?.c ?? 0,
    promise: q("select outcome, count(*) c from soul_promises group by outcome"),
    gate: q("select code, count(*) c from soul_gate_stats group by code order by c desc limit 20"),
    snapshots: q("select count(*) c, max(version) v from soul_snapshots")[0] ?? {},
    ledger: q("select action, count(*) c from soul_ledger group by action"),
    l1: q("select count(*) c from l1_records")[0]?.c ?? 0,
  };
}

/** 每层 active/degraded/frozen 计数：判「八层是否真的都活着」而不是只看总行数。 */
async function layerStats(store) {
  const items = await store.listSoulPersona(TENANT);
  const out = {};
  for (const it of items) {
    const row = (out[it.layer] ??= { active: 0, degraded: 0, frozen: 0, other: 0 });
    if (it.state === "active") row.active += 1;
    else if (it.state === "degraded") row.degraded += 1;
    else if (it.state === "frozen") row.frozen += 1;
    else row.other += 1;
  }
  return out;
}

async function main() {
  const fixture = loadFixture();
  PERSON_BY_USER = new Map(fixture.persons.filter((p) => p.platformId).map((p) => [p.platformId, p.key]));
  const dbPath = argDb ? path.resolve(argDb.split("=")[1]) : path.join(OUT_DIR, "harness-vectors.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  if (fs.existsSync(dbPath)) fs.copyFileSync(dbPath, dbPath.replace(/\.db$/u, "-prev.db"));
  if (fs.existsSync(dbPath)) fs.rmSync(dbPath);
  const store = new VectorStore(dbPath, 0);
  const init = store.init();
  if (!init || store.isDegraded?.()) throw new Error("store init failed");
  const personKeys = await seedPersons(store, fixture);
  const missing = fixture.persons.filter((p) => p.platformId && !personKeys.has(p.key)).map((p) => p.key);

  // A3r2：同对象活池上限撤回计数（跨 tick 累计）。上限撤回不进账本，只能从 report 取。
  const caps = { historyCapped: 0, reviveCapped: 0, ticksWithCap: 0 };
  const byDay = new Map();
  for (const s of fixture.sessions) {
    const d = dayKey(s.startAt);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(s);
  }
  // 回放必须是「日历天」而不是「有对话的天」：沉默日也要跑 tick，
  // 否则 30 天生命周期降级、21 天断联失效这些时间不变量永远测不到。
  const days = [];
  const spanFrom = fixture.span?.from ? dayKey(fixture.span.from) : [...byDay.keys()].sort()[0];
  const spanTo = fixture.span?.to ? dayKey(fixture.span.to) : [...byDay.keys()].sort().slice(-1)[0];
  for (let t = Date.parse(spanFrom + "T00:00:00.000Z"); t <= Date.parse(spanTo + "T00:00:00.000Z"); t += 86400000) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  if (days.length === 0) days.push(...[...byDay.keys()].sort());
  // --days=N 的含义是「回放最近 N 个日历天」。旧实现 `days.splice(MAX_DAYS)` 从**尾部**截断：
  // span 08-10→11-08 共 91 个日历天，--days=90 丢掉的正是最新的一天（11-08 的 8 轮），
  // 回放状态停在倒数第二天，而 result.fixtureTurns 仍按 fixture 全量算 → 矩阵 A2 必然误判 FAIL。
  // 现在保留最近的 N 天，并把「本次真正灌入的轮次」单独记进 expectedL0 供矩阵对账。
  if (MAX_DAYS > 0 && days.length > MAX_DAYS) days.splice(0, days.length - MAX_DAYS);
  // maxUpdatedPerCycle 是「每 tick 最多接受几条改写候选」：缺省 3 对 8 层人格明显不够，
  // 90 天回放里 identity/values/self 长期抢不到名额、被生命周期降级后救不回来。
  // 这里调到 8 验证「名额够就不衰亡」，生产缺省是否跟着调另行评估。
  const config = { ...resolveSoulConfig({}), updateIntervalHours: 0, episodeWindowDays: 120, personName: "何辰", maxUpdatedPerCycle: 8 };
  const rewriter = makeRewriter();
  const profiler = profileStub();
  const traitJudge = createTraitJudge(makeTraitJudgeRunner());
  const timeline = [];
  let seeded = 0;
  // 本次回放真正会灌进 L0 的轮次（按被保留的 days 计），供矩阵 A2 对账；
  // fixtureTurns 是语料全量，截断后两者不该相等，拿全量比会让 A2 恒 FAIL。
  const keptDaySet = new Set(days);
  // r68 实测：A2 报「l0=269 / expectL0=259」，差的 10 行是 ft-s01a（开在窗口前一天 2026-08-10）。
  // 它没被 seedL0 灌（seeded 不含它），却被 rows 喂给了 runSoulMaintenance —— 喂料判据只写「不晚于当天」，
  // 没写「不早于窗口第一天」，于是窗口外的会话从喂料口漏进了 L0。
  // 判据与喂料口取同一个区间，两个数字才对得上，回放也才是真的 90 天。
  const firstKeptDay = days[0] ?? "";
  const expectedL0 = fixture.sessions.reduce(
    (n, s) => n + (keptDaySet.has(dayKey(s.startAt)) ? s.turns.length : 0),
    0,
  );
  // A4：同一段 L0 重复灌入是否翻倍——最后一轮 tick 之后用同一批 rows 再跑一次 tick，
  // 比较 soul_episodes 增量。游标语义正确时 Δ 应为 0；Δ≥1 说明同段被重新抽成新事件。
  let lastRows = [];

  for (const day of days) {
    const now = day + "T18:00:00.000Z";
    let l1Refs = 0;
    for (const s of byDay.get(day) ?? []) {
      s.turns.forEach((t, i) => {
        seedL0(store, s, t, i);
        seeded += 1;
        l1Refs += seedL1(store, s, t, i, personKeys);
      });
    }
    const rows = [];
    lastRows = rows;
    for (const s of fixture.sessions) {
      const started = dayKey(s.startAt);
      if (started > day) continue;
      // 窗口第一天之前的会话不进喂料：否则 --days=N 截掉的那几天会从喂料口漏回来（r68 A2 实测多 10 行）。
      if (firstKeptDay !== "" && started < firstKeptDay) continue;
      s.turns.forEach((t, i) => {
        rows.push({
          record_id: s.sessionKey + "-l0-" + String(i + 1),
          session_id: s.sessionKey,
          role: t.role,
          user_id: t.role === "user" ? t.userId || "" : "",
          agent_id: AGENT,
          message_text: t.text,
          recorded_at: t.at,
          timestamp: Date.parse(t.at),
        });
      });
    }
    const recentL0 = async () => rows;
    const report = await runSoulMaintenance({
      store,
      tenant: TENANT,
      now,
      trigger: "manual",
      config,
      recentL0,
      recentRecords: async () => L1_ALL.slice(-200),
      llmCallBudget: 8,
      readAgentProfile,
      rewriter,
      personProfiler: profiler,
      traitJudge,
    });
    if (report.personProfile) {
      console.log("PROF", day, JSON.stringify(report.personProfile).slice(0, 700));
    }
    // A3r2：同对象活池上限的撤回数必须能被矩阵读到——它不进账本（日记不冒充人格变更），
    // 所以只能靠 report 透出；不落进 result 的话矩阵永远看不到「上限到底吃掉了多少条」。
    caps.historyCapped += Number(report.historyCapped ?? 0);
    caps.reviveCapped += Number(report.reviveCapped ?? 0);
    if ((report.historyCapped ?? 0) > 0 || (report.reviveCapped ?? 0) > 0) caps.ticksWithCap += 1;
    timeline.push({ day, seeded, l1Refs, admitted: report.admitted, rejected: report.rejected, frozen: report.frozen, degraded: report.degraded, ...counts(store) });
    console.log(day, "ep=" + counts(store).episodes, "persona=" + JSON.stringify(counts(store).personaByLayer), "rel=" + counts(store).relations, "human=" + counts(store).humanRows);
  }

  const a4Before = counts(store).episodes;
  let a4 = { before: a4Before, after: a4Before, delta: 0, admitted: null, rejected: null, error: null };
  try {
    const repeat = await runSoulMaintenance({
      store, tenant: TENANT, now: days[days.length - 1] + "T19:00:00.000Z", trigger: "manual", config,
      recentL0: async () => lastRows,
      recentRecords: async () => L1_ALL.slice(-200),
      llmCallBudget: 8, readAgentProfile, rewriter, personProfiler: profiler, traitJudge,
    });
    const after = counts(store).episodes;
    a4 = { before: a4Before, after, delta: after - a4Before, admitted: repeat.admitted ?? null, rejected: repeat.rejected ?? null, error: null };
  } catch (err) {
    a4.error = err instanceof Error ? err.message : String(err);
  }
  const final = counts(store);
  const card = await assembleSoulCard({ store, tenant: TENANT, persist: false, now: new Date(days[days.length - 1] + "T18:00:00.000Z").toISOString(), readAgentProfile });
  const result = {
    dbPath,
    a4,
    days: days.length,
    seeded,
    expectedL0,
    fixtureTurns: fixture.sessions.reduce((a, s) => a + s.turns.length, 0),
    personsSeeded: personKeys.size,
    personsMissing: missing,
    final,
    timeline,
    caps,
    card: {
      chars: card.chars,
      hash: card.hash,
      warnings: card.warnings,
      identity: String((card.identity && (card.identity.text ?? card.identity)) ?? ""),
      anchor: String((card.anchor && (card.anchor.text ?? card.anchor)) ?? ""),
      layers: await layerStats(store),
    },
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // --json=path 之前只是写在用法注释里、实现没接（2026-11-20 修）：两次回放都写同一个 harness-result.json，
  // 第二遍的 --json=r34-h2.json 永远不会生成，矩阵就报 ENOENT。现在按参数落盘，未给时仍回落到默认文件名。
  const argJson = process.argv.find((a) => a.startsWith("--json="));
  const jsonPath = argJson ? path.resolve(argJson.split("=")[1]) : path.join(OUT_DIR, "harness-result.json");
  fs.writeFileSync(jsonPath, JSON.stringify(result, null, 1));
  console.log("wrote " + jsonPath);
  console.log(JSON.stringify({ final, card: result.card }, null, 1));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
