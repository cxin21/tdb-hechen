/**
 * 卡渲染账本 —— 判据6（数据真驱动）里 Core 侧的半张纸。
 *
 * 为什么需要它：`GET /v3/soul/card` 的 `textHash` 是 `sha256(卡正文)`，只活在响应体里，
 * 服务端既不落库也不写 journal。于是 `/v3/soul/injection/stats` 只能拿插件自报的
 * 段行 cardHash 与插件自报的绑定 hash 互相对账——两边都出自插件，属自证，不是端到端。
 *
 * 这里在渲染那一刻把 (ts, version, textHash, chars, tenant) 追加进一行 JSONL：
 * 之后 stats 若在某条插件段行/绑定行里看到同一个 64 hex，就同时证明了
 *   ① Core 确实渲染过这串字节（账本里有）；
 *   ② 这串字节确实被插件取走并进了提示词（插件行里有）。
 * 两者相遇才是「卡取到 → 进 system prompt」的正证据。
 *
 * 约束：只追加、不落库（不动 schema，回滚 = 删文件）、失败 fail-open（账本写不进去不能让取卡失败）。
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

/** 一条渲染记录：字段与 stats 的证明面一一对应，别加语义含糊的字段。 */
export interface CardRenderRecord {
  /** ISO 时间（渲染时刻）。 */
  ts: string;
  /** 卡版本号（soul_snapshots.version 同源）。 */
  version: number;
  /** sha256(卡正文)，小写 64 hex；与 GET /v3/soul/card 的 textHash 逐字相同。 */
  textHash: string;
  chars: number;
  teamId: string;
  userId: string;
  agentId: string;
  /**
   * 判据6「回复体现」用的签名短语（卡自己用「」把说话习惯引出来的那批词）。
   * 渲染时抽一次随行落账，stats 才不用回头再取一次卡——取卡会推进版本号，破坏只读面。
   */
  signatures?: string[];
}

/**
 * 从卡正文里抽「签名短语」。
 *
 * 为什么抽「」里的东西：卡（ADR-0028 v13）用「」把 agent 自己的说话习惯原样引出来，
 * 例如 说话 段写着「爱用『说一声』『等你拍板』『要不要我』」。这是卡唯一一处
 * **把风格声明成可判读字符串**的地方，所以它天然就是「回复体现人格」的判据词表，
 * 不需要另外维护一份手写清单（手写清单会随卡漂移而失真）。
 *
 * 过滤规则（都在测试里锁住）：2–12 字；不含标点/空白/换行；去重保序；上限 max 个。
 *
 * A4（2026-11-20 复核）指出的两类假阳性，这里一并收掉：
 *  1. 读法段里的禁令句——卡开头写着「不说『我的设定』『我的特质是』这类话」，
 *     那是**禁止**说的词，抽成签名后等于「说了禁语才算有人格」，方向是反的。
 *  2. 我们段里引用的用户原话——「你改这个干什么」是他当时那句质问，
 *     不是 agent 的说话习惯。
 * 处理：只扫风格块（性格/说话/我们），再剔掉第二/第三人称开头的句子（那是转述不是自述）。
 * 找不到任何风格块时退回整卡扫（老调用方传的是片段，不该被这里判死）。
 */
const SIGNATURE_BLOCK_TITLES: ReadonlySet<string> = new Set<string>(["性格", "说话", "我们"]);
/** 转述句起手：你/他/她/它/您 —— 签名短语是 agent 自述习惯，不是引述别人。 */
const QUOTED_SPEECH_PREFIX = /^[你他她它您]/u;
/**
 * 陈述/评价句的典型字眼。签名短语是「挂在嘴边的一个说法」，不是一句话里的宾语。
 * A4（2026-11-20 复核）复核：注释宣称禁令句与转述原话已收掉，实现却只有「块标题白名单 +
 * 起手人称」两道。块标题这条路在生产上是空的——卡的分块方式是「标题\n正文」再空行拼接
 * （见 card-v13 的 renderV13Block），块首行是「性格」不是卡头，所以读法常量与「我们」段
 * 都留在整卡扫描范围里，实测每版卡都还在产出「我的设定」「我的特质是」「你改这个干什么」。
 * 这里再补两道与块结构无关的判据：句内出现陈述字眼、或以『的』收尾（定语残片）。
 */
const STATEMENT_WORDS = /(?:我的|我是|我是说|这类|这种|你说的|他说的|我说)/u;

export function extractSignaturePhrases(cardText: string, max = 24): string[] {
  const scoped = scopeToSignatureBlocks(cardText);
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /「([^「」\n]{2,12})」/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(scoped)) !== null) {
    const token = m[1]!.replace(/\s+/gu, "").trim();
    if (token.length < 2 || token.length > 12) continue;
    if (/[，。；：、！？,.;:!?"'（）()【】《》]/u.test(token)) continue;
    if (QUOTED_SPEECH_PREFIX.test(token)) continue;
    if (STATEMENT_WORDS.test(token)) continue;
    if (token.endsWith("的")) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= max) break;
  }
  return out;
}

/** 卡正文按空行分块，块首行是标题；只留风格块。没有可识别块时原样返回。 */
function scopeToSignatureBlocks(cardText: string): string {
  const chunks = cardText.split("\n\n");
  const style = chunks.filter((chunk) => SIGNATURE_BLOCK_TITLES.has((chunk.split("\n")[0] ?? "").trim()));
  return style.length > 0 ? style.join("\n\n") : cardText;
}

/** 追加一行渲染记录；目录不存在就建。任何 IO 异常都吞掉——取卡不能因为账本挂掉。 */
export function appendCardRender(filePath: string, record: CardRenderRecord): void {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
  } catch {
    /* fail-open：账本缺失只让证明面退回旧口径，不影响取卡 */
  }
}

export interface CardRenderLedger {
  /** 窗口内账本行数（含无法解析的坏行不计）。 */
  rows: number;
  /** 窗口内出现过的 textHash 集合。 */
  hashes: Set<string>;
  /** 窗口内出现过的签名短语（各版本卡的并集；用于「回复体现」探针）。 */
  signatures: Set<string>;
  /** 窗口内最早一条渲染的时间（ms）；回复的 before/after 切点。无行时为 null。 */
  firstTsMs: number | null;
}

/** 租户过滤：不给就不隔离（老调用方/单测），给了就只认这一行的归属。 */
export interface CardRenderTenantFilter {
  teamId?: string;
  userId?: string;
  agentId?: string;
}

function matchesTenant(rec: Partial<CardRenderRecord>, tenant: CardRenderTenantFilter | undefined): boolean {
  if (tenant === undefined) return true;
  if (tenant.teamId !== undefined && (rec.teamId ?? "default") !== tenant.teamId) return false;
  if (tenant.userId !== undefined && (rec.userId ?? "default") !== tenant.userId) return false;
  if (tenant.agentId !== undefined && (rec.agentId ?? "default") !== tenant.agentId) return false;
  return true;
}

/**
 * 读窗口内的渲染 hash 集合。窗口按 `ts` 过滤（不是文件 mtime），坏行跳过不报错：
 * 账本是旁证材料，读坏一行不该把整张证明面打成 500。
 *
 * A4（2026-11-20 复核）：账本此前是全库混合的，读侧不做租户隔离 → 「本租户命中」可以被
 * 别的租户的渲染行凑出来（生产账本里就有 team=default 的 13 行）。`tenant` 传了才过滤，
 * 不传保持旧行为，老调用方与单测逐字不变。
 */
export function readCardRenderHashes(
  filePath: string,
  sinceMs: number,
  tenant?: CardRenderTenantFilter,
): CardRenderLedger {
  const ledger: CardRenderLedger = { rows: 0, hashes: new Set<string>(), signatures: new Set<string>(), firstTsMs: null };
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    return ledger;
  }
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null) continue;
    const rec = parsed as Partial<CardRenderRecord>;
    if (typeof rec.textHash !== "string" || !/^[0-9a-f]{64}$/u.test(rec.textHash)) continue;
    const at = typeof rec.ts === "string" ? Date.parse(rec.ts) : Number.NaN;
    if (!Number.isFinite(at) || at < sinceMs) continue;
    if (!matchesTenant(rec, tenant)) continue;
    ledger.rows += 1;
    ledger.hashes.add(rec.textHash);
    if (ledger.firstTsMs === null || at < ledger.firstTsMs) ledger.firstTsMs = at;
    if (Array.isArray(rec.signatures)) {
      for (const sig of rec.signatures) {
        if (typeof sig !== "string") continue;
        const token = sig.trim();
        if (token.length < 2 || token.length > 12) continue;
        ledger.signatures.add(token);
      }
    }
  }
  return ledger;
}
