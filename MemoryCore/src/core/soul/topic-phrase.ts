/**
 * 稳定短指称：把一句话压成「这件事是关干什么的」那一小段名词短语。
 *
 * 为什么需要它（ADR-0055）：事件对象原先在抽不到语义锚时退回整句 stance（`episode.ts:1000`），
 * 于是「注入预算又超了，这次怎么压」和「注入预算再超就别发了」落成两个对象，
 * 重复计数（ADR-0049，键 = object + kind）与被说服（ADR-0051，object 逐字相等）跨句永不配对——
 * 这两条能力只在手造 `object="注入预算"` 的函数级用例里绿过。
 *
 * 口径：只取句首的名词片段，遇到谓语/疑问词就切；切完不是 2–12 字、或不含中文，返回空串。
 * 返回空串表示「这句里没有可复用的短指称」，不表示这件事没发生——调用方按「未定位」处理。
 */
export const TOPIC_MIN_CHARS = 2;
export const TOPIC_MAX_CHARS = 12;

/** 句首的说话人/语气垫片：剥掉它们，剩下的才是话题。 */
const LEADING_FILLERS =
  /^(?:(?:关于|对于|针对|我觉得|我想说|我想|我要|我得|我在|我来|你看|你得|你能|你能不能|那|那么|麻烦|请|帮我|我们需要|需要|还有|另外|这个|那个|这件|那件|我们|我|你|他|她|它)\s*[，,、：:]?\s*)+/u;

/**
 * 谓语/疑问边界：从这里开始不再是「关于什么」，而是「怎么了 / 要怎样」。
 * 顺序无关（取最早出现的位置），所以常见的疑问词与程度副词放在一起。
 */
const PREDICATE_CUT =
  /(?:到底|究竟|什么时候|多久|怎么办|怎么|为什么|为啥|什么|哪里|哪个|多少|如何|是不是|能不能|要不要|有没有|行不行|你|您|他|她|我|已经|又|还|也|总是|老是|一直|太|不|没|别|再|就|才|都|会|能|要|该|得|是|有|把|被|让|给|补完|补上|修好|修|改|加上|加|去掉|删掉|删|做完|弄|搞|处理|看|问|说|超了|超|崩|挂|坏|错|漏|慢|快|多|少)/u;

/** 名词短语后面常见的赘尾：「门禁这块」「预算的事」「口径一下」。 */
const TRAILING_DEBRIS = /(?:这块|那块|这个|那个|这件事|那件事|的问题|的事|的话|一下|了吧|了吗|了|吗|呢|吧|啊|呀)$/u;

/** 泛称：换件事也成立，不能当锚。 */
const GENERIC = /^(?:这件事|这事|此事|这个问题|那个问题|上述问题|东西|情况|问题|事情)$/u;

const HAS_CJK = /[\u4e00-\u9fa5]/u;

/** 压空白与首尾标点，供内部与调用方共用。 */
export function normalizeTopicText(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\s+/gu, " ")
    .replace(/^[\s「"'（(【\[]+/u, "")
    .replace(/[\s」"'）)】\]，,。！!？?；;：:、]+$/u, "")
    .trim();
}

/**
 * 取稳定短指称。取不到返回空串（绝不退回整句：整句对象会让跨句配对全部失效，
 * 也会把「他」「例会」这类指代/场地写进事件）。
 */
export function topicOf(raw: string | null | undefined): string {
  let s = normalizeTopicText(raw);
  if (s === "") return "";
  // 语义前缀（「提问：xxx」）先剥，否则切出来是标签本身。必须在分句切分之前：
  // 「提问：注入预算又超了」按冒号切开就只剩「提问」，话题整段丢掉。
  s = s.replace(/^[\u4e00-\u9fa5]{2,6}[：:]\s*/u, "");
  // 只在第一个分句里找：跨分句拼出来的「话题」不是话题（冒号不算分句边界，上面已剥）。
  s = s.split(/[，,。；;！!？?、]/u)[0] ?? s;
  s = s.replace(LEADING_FILLERS, "");
  const cut = PREDICATE_CUT.exec(s);
  if (cut && cut.index > 0) s = s.slice(0, cut.index);
  else if (cut && cut.index === 0) return "";
  s = s.replace(/\s+/gu, "");
  // 赘尾可能叠加两三层（「预算这块的事」）。
  for (let i = 0; i < 3; i += 1) {
    const stripped = s.replace(TRAILING_DEBRIS, "");
    if (stripped === s) break;
    s = stripped;
  }
  s = s.replace(/[的了着]+$/u, "");
  if (s.length < TOPIC_MIN_CHARS || s.length > TOPIC_MAX_CHARS) return "";
  if (!HAS_CJK.test(s)) return "";
  if (GENERIC.test(s)) return "";
  return s;
}

/**
 * 两句话是不是在说同一件事：先各自压成短指称再逐字比。
 * 读侧用它兜历史行（旧行 object 是整句，压完才配得上新行）。
 */
export function sameTopic(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = topicOf(a);
  const y = topicOf(b);
  return x !== "" && x === y;
}