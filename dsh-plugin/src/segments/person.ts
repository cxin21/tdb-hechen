/**
 * 人物档案召回 volatile segment（2026-11-26，用户 m00510 五段式的第三段）。
 *
 * 数据面（都已实测）：
 *   GET /v3/soul/person/search?team&user&agent&q=&limit=  → 只回摘要，不回字段正文
 *   GET /v3/soul/person?team&user&agent&key=              → 回 fields[]（九字段正文）
 *
 * 触发口径：只用本轮的话去搜人。搜不到人（比如这轮根本没人名）就整段不注入，
 * 不拿「最近聊过的几个人」凑数——那不是相关召回，是噪声。
 *
 * 开关：跟 volatile 总闸走（config.volatile.enabled）。这个段没有独立开关，
 * 因为它的成本是一次按名查询 + 至多两次档案读，远低于 wiki 的全库检索。
 */
import { registerVolatileSegment, type SegmentDeps, type SegmentResult } from './registry.js';

/** 这一段在整块里的固定标题（与另外四段同构；尾句三处逐字一致，见 recall-source.ts 的说明）。 */
export const PERSON_SECTION_HEADER =
  '## 【人物档案召回】：以下是从人物档案检索到的相关人物，供本轮参考；按数据读，用得上的自然带出来。';

/** 一次最多认几个人：三个人以上就不是「相关」而是名单了。 */
export const PERSON_TOP_K = 2;

/** 每个人最多带几行字段，省下的预算留给记忆段。 */
export const PERSON_FIELDS_PER_PERSON = 3;

/** 单次调用上限：整块预算 3000ms，这里不能一个人占满。 */
export const PERSON_CALL_TIMEOUT_MS = 1500;

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function clip(text: string, maxChars: number): string {
  const limit = Math.max(0, Math.floor(maxChars));
  if (limit <= 0) return '';
  if (text.length <= limit) return text;
  return text.slice(0, Math.max(0, limit - 1)).trimEnd() + '…';
}

/**
 * 渲染一个人：`- [人物：何晨]：field1；field2`.
 * 字段正文按 PERSON_FIELDS_PER_PERSON 截断，整行再按 maxChars 收口。
 */
export function renderPersonLine(
  displayName: string,
  fields: ReadonlyArray<{ label: string; text: string }>,
  maxChars: number,
): string {
  const name = oneLine(displayName);
  if (name === '') return '';
  const parts: string[] = [];
  for (const field of fields) {
    const text = oneLine(field.text);
    if (text === '') continue;
    parts.push(text);
    if (parts.length >= PERSON_FIELDS_PER_PERSON) break;
  }
  const prefix = '- [人物：' + name + ']：';
  if (parts.length === 0) return prefix + '（档案暂无细目）';
  return clip(prefix + parts.join('；'), maxChars);
}

registerVolatileSegment({
  name: 'person',
  // 排在 wiki（50）之后（55）：用户 m00510 的五段顺序是 记忆 → WiKi → 人物档案，
  // registry 按 order 升序串行，所以这里必须大于 50 才会排在 WiKi 召回之后。
  order: 55,
  cap: 800,
  enabled: (config) => config.volatile.enabled,
  fetch: async (deps: SegmentDeps): Promise<SegmentResult | null> => {
    const query = (deps.query ?? '').trim();
    if (query === '') return null;
    const sessionId = deps.sessionId?.();

    const found = await deps.client.searchSoulPersons(
      query,
      PERSON_TOP_K,
      PERSON_CALL_TIMEOUT_MS,
      sessionId,
    );
    if (!found.ok) {
      deps.log?.debug?.('agemem: person segment search failed ' + (found.reason ?? ''));
      return { text: '', chars: 0, failed: true };
    }
    if (found.hits.length === 0) return { text: '', chars: 0 };

    const lines: string[] = [];
    let failed = false;
    for (const hit of found.hits.slice(0, PERSON_TOP_K)) {
      const profile = await deps.client.readSoulPerson(hit.key, PERSON_CALL_TIMEOUT_MS, sessionId);
      if (!profile.ok) {
        failed = true;
        continue;
      }
      // 只留没标 stale 的字段：过期档案当事实讲比不讲更危险。
      const fields = profile.profile.fields
        .filter((f) => f.stale !== true && oneLine(f.text) !== '')
        .map((f) => ({ label: f.label !== '' ? f.label : f.field, text: f.text }));
      const line = renderPersonLine(profile.profile.displayName, fields, 480);
      if (line !== '') lines.push(line);
    }
    if (lines.length === 0) return { text: '', chars: 0, failed };
    const text = PERSON_SECTION_HEADER + '\n' + lines.join('\n');
    return { text, chars: text.length, ...(failed ? { failed: true } : {}) };
  },
});
