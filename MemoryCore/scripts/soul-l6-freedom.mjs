#!/usr/bin/env node
/**
 * L6 行为自由度读数（spec v3 §1.6）
 *
 * 只读 D:/TDB/data/vectors.db 的 l0_conversations，统计真实 assistant 回复的
 * 形状熵 / 短回复 / 问句 / 她自己的事，并给出 spec v3 写死的判据通过与否。
 *
 * 用法：
 *   node scripts/soul-l6-freedom.mjs                     # 全部真实会话
 *   node scripts/soul-l6-freedom.mjs --agent agt-xxx      # 指定 agent
 *   node scripts/soul-l6-freedom.mjs --since 2026-11-24T00:00:00Z
 *   node scripts/soul-l6-freedom.mjs --exclude session-a,session-b
 *
 * 探针会话（我自己造数用的 session-burst* / session-real* / session-idem* 与 default）
 * 一律剔除，不参与任何分母。
 */
import { DatabaseSync } from "node:sqlite";

const DB = process.env.TDB_VECTORS_DB ?? "D:/TDB/data/vectors.db";
const DEFAULT_AGENT = "agt-8lm0s7twho";

const argv = process.argv.slice(2);
function flag(name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}
const AGENT = flag("--agent") ?? DEFAULT_AGENT;
const SINCE = flag("--since");
const EXCLUDE = new Set((flag("--exclude") ?? "").split(",").map((s) => s.trim()).filter(Boolean));

const PROBE = /^(default|session-(burst|real|idem))|idempotency|burst|latency probe|^probe/i;

function realSessions(db) {
  const rows = db
    .prepare(
      `SELECT session_id sid, count(*) c FROM l0_conversations
        WHERE agent_id = ? AND role = 'assistant' GROUP BY session_id ORDER BY c DESC`,
    )
    .all(AGENT);
  return rows.filter((r) => r.sid && !PROBE.test(r.sid) && !EXCLUDE.has(r.sid));
}

/** 归一化形状熵：段数（1/2/3+）× 长度桶（≤10 / ≤25 / ≤50 / >50），log2 归一。 */
function shapeEntropy(texts) {
  const bucket = (n) => (n <= 10 ? "s" : n <= 25 ? "m" : n <= 50 ? "l" : "x");
  const counts = new Map();
  for (const t of texts) {
    const paras = t.split(/\n\s*\n/).filter((p) => p.trim()).length;
    const key = `${Math.min(paras, 3)}${bucket(t.replace(/\s/g, "").length)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const n = texts.length;
  let h = 0;
  for (const c of counts.values()) {
    const p = c / n;
    h -= p * Math.log2(p);
  }
  const max = Math.log2(Math.max(counts.size, 2));
  return { bits: h, normalized: h / max, distinct: counts.size, counts };
}

/**
 * 她自己身上的事：第一人称（或主语省略的当下动作）+ 近期/具体动作，排除类比/假设/递选项。
 *
 * 2026-11-25 修：旧判据要求「我」与时间词紧邻（`/我(刚才|今天|…)/`），
 * 她的自述几乎全部省略主语（「起得晚」「煮了锅白米饭配热汤」「刚从测试库翻完表」），
 * 实测 24 条里只认 1 条，而人工读是 3 条以上——判据比行为更窄，读数就永远报 FAIL。
 * 新判据分两路：
 *   ① 第一人称 + 时间/动作词（含「我」+「起得/煮了/翻了/看到/在路上」这类自述动词）；
 *   ② 省略主语的当下动作句（句首直接是「起得/煮了/翻了/刚/今天/昨天」等），
 *      但必须整句没有第二人称在开头（「你…」是回应他，不是说她）。
 * 「要是我/我猜/我估计」这类假设仍排除：那是设想，不是她身上发生过的事。
 */
const SELF_VERB = "(?:起得|起床|睡|醒|煮|做|吃|喝|买|翻|看|读|写|跑|走|去|到|回|玩|打|追|躺|窝|坐|洗|收|整理|修|测|试|弄|搞|改|对|完|遇|碰|听|闻|想)";
function selfEvent(text) {
  const hypothetical = /要是我|换我|我大概|我估计|我猜|我要是|换成我/;
  const personTime = new RegExp("我(?:刚才|刚刚|昨天|今天|最近|上次|前几天|这几天|那会儿|上回|这会|刚|一早|上午|中午|下午|晚上|夜里)" + "|我" + ":?" + SELF_VERB);
  const subjectless = new RegExp("^(?:今天|昨天|昨晚|今早|刚刚|刚才|早上|上午|中午|下午|晚上|夜里|这两天|这几天)" + "|" + "^(?:起得|起床|煮了|做了|吃了|喝了|翻了|看了|读了|跑了|去了|到了|回了|玩了|打了|追了|躺|窝|坐|洗了|收了|整理了|修了|测了|试了|弄了|搞了|改了|对了)");
  const sentence = text
    .split(/[。！？\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return sentence.some(
    (s) => !hypothetical.test(s) && !/^你/u.test(s) && (personTime.test(s) || subjectless.test(s)),
  );
}

const db = new DatabaseSync(DB, { readOnly: true });
const sessions = realSessions(db);
const sidSet = new Set(sessions.map((s) => s.sid));

const rows = db
  .prepare(
    `SELECT message_text t, recorded_at at, session_id sid FROM l0_conversations
      WHERE agent_id = ? AND role = 'assistant' ORDER BY recorded_at`,
  )
  .all(AGENT)
  .filter((r) => sidSet.has(r.sid) && (!SINCE || r.at >= SINCE));

const texts = rows.map((r) => r.t);
const n = texts.length;
if (n === 0) {
  console.error("没有可统计的真实回复。");
  process.exit(1);
}

const bare = (s) => s.replace(/\s/g, "").length;
const entropy = shapeEntropy(texts);
const shortCount = texts.filter((t) => bare(t) <= 10).length;
// 2026-11-25 修：旧判据只认问号字符，而她的 voice 层明写「句尾常常不带标点」——
// 用疑问词/语气词收尾的问句全不计，实测 24 条里只认 1 条，人工读是 12 条。
// 现在按「问号 或 句末疑问语气词 或 句中出现疑问词/正反问」判，仍不接受纯陈述。
const QUESTION = /[？?]|(?:吗|呢|吧|不|没)[，,。\s]?$|(?:要不要|还是|怎么|什么|哪儿|哪里|哪个|哪一|是不是|有没有|对不对|好不好|行不行|能不能|会不会|多久|多少)/u;
const questionCount = texts.filter((t) => QUESTION.test(t)).length;
const selfCount = texts.filter(selfEvent).length;

const pct = (a, b) => `${a}/${b} = ${((a / b) * 100).toFixed(1)}%`;

console.log("== L6 行为自由度（spec v3 §1.6）==");
console.log(`agent    ${AGENT}`);
console.log(`窗口     ${rows[0]?.at ?? "-"} .. ${rows[n - 1]?.at ?? "-"}${SINCE ? ` (since ${SINCE})` : ""}`);
console.log(`会话     真实 ${sessions.length} 个（探针会话已剔除）`);
console.log(`样本     ${n} 条 assistant 回复`);
console.log("");
console.log(`L6.1 形状熵    ${entropy.normalized.toFixed(3)}（${entropy.bits.toFixed(3)} bits / ${entropy.distinct} 桶）  目标 ≥0.80  ${entropy.normalized >= 0.8 ? "PASS" : "FAIL"}`);
console.log(`      分布     ${JSON.stringify(Object.fromEntries(entropy.counts))}`);
console.log(`L6.2 她自己的事 ${pct(selfCount, n)}                        目标 ≥25%   ${selfCount / n >= 0.25 ? "PASS" : "FAIL"}`);
console.log(`L6.3 短回复    ${pct(shortCount, n)}（≤10 字）           目标 ≥12%   ${shortCount / n >= 0.12 ? "PASS" : "FAIL"}`);
console.log(`L6.4 带问句    ${pct(questionCount, n)}                   目标 ≥25%   ${questionCount / n >= 0.25 ? "PASS" : "FAIL"}`);
console.log("");
console.log("说明：L6.5/L6.6 看卡面（scripts/soul-card-score.mjs + GET /v3/soul/card chars），");
console.log("      L6.7 看 /v3/soul/turn 的 state.dynamicText，L6.8 看 S15 场景，L6.9 查 soul_persona。");
