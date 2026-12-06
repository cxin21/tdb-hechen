import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStarmapGraph } from '../../data/graph';

/**
 * t5：首屏分层拉取的 limit 必须落在内核上限内，并显式声明真正生效的取值。
 *
 * 内核 paginationSchema（MemoryCore/src/gateway/generated/schemas.ts:41-44）是
 * `z.int().min(1).max(100)`；BFF /chat-memory/layer 也按 100 截断
 * （MemoryPanel/tests/chat-memory-layer-limit.test.ts 覆盖）。
 * 旧实现要 L1 1200 / L2 140 —— 必然越界被截，前端却按「拿到了这么多」继续。
 *
 * 这里用源码契约守住两件事：
 *   1. LAYER_PAGE_LIMITS 每个值都在 1..100 内，且三处 layer() 调用都用它（不再写字面量）；
 *   2. 首屏分层请求严格 4 路并发（3 层 + 人物），且「本页顶满上限 ⇒ 服务端已截断」
 *      的判定接到了 buildStarmapGraph 的 pageTruncated 上。
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const providerPath = path.resolve(here, '..', 'StarmapProvider.tsx');

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
}

const source = stripComments(fs.readFileSync(providerPath, 'utf8'));

/** 从源码里取出 LAYER_PAGE_LIMITS 的字面量，不在测试里 import 组件（组件会拉 React/store） */
function readPageLimits(): Record<string, number> {
  const m = /export const LAYER_PAGE_LIMITS = \{([^}]*)\}/.exec(source);
  expect(m, 'StarmapProvider 必须导出 LAYER_PAGE_LIMITS 字面量').not.toBeNull();
  const out: Record<string, number> = {};
  for (const part of m![1]!.split(',')) {
    const kv = /^\s*(\w+)\s*:\s*(\d+)\s*$/.exec(part);
    if (!kv) continue;
    out[kv[1]!] = Number(kv[2]);
  }
  return out;
}

describe('首屏分层 limit 与内核上限 100 对齐', () => {
  it('LAYER_PAGE_LIMITS 三个值都在 1..100 内', () => {
    const limits = readPageLimits();
    expect(Object.keys(limits).sort()).toEqual(['L1', 'L2', 'L3']);
    for (const [layer, value] of Object.entries(limits)) {
      expect(value, `${layer} 上限不得超过内核 100`).toBeLessThanOrEqual(100);
      expect(value, `${layer} 下限不得小于内核 1`).toBeGreaterThanOrEqual(1);
    }
  });

  it('三处 chatMemoryApi.layer 调用都用 LAYER_PAGE_LIMITS，不再写越界字面量', () => {
    const calls = [...source.matchAll(/chatMemoryApi\.layer\([^)]*\)/g)].map((m) => m[0]);
    // 首屏 3 层；其余调用点在别处，这里只校验出现过的每个调用都不带超限字面量
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const call of calls) {
      const literal = /,\s*\d+\s*\)/.exec(call);
      expect(literal, `layer() 调用里不该出现数字字面量 limit：${call}`).toBeNull();
    }
    for (const layer of ['L1', 'L2', 'L3']) {
      expect(source, `缺少对 ${layer} 的按常量取 limit`).toContain(
        `chatMemoryApi.layer(activeBlockId, '${layer}', LAYER_PAGE_LIMITS.${layer})`,
      );
    }
    // 历史越界值不得回来
    expect(source.includes('1200')).toBe(false);
    expect(source.includes(', 140)')).toBe(false);
  });

  it('首屏分层请求是 4 路并发（3 层 + 人物），没有串行化或额外发散', () => {
    const block = /const \[l1, l2, l3, persons\] = await Promise\.all\(\[([\s\S]*?)\]\);/.exec(source);
    expect(block, '首屏必须用一次 Promise.all 并发取 4 份数据').not.toBeNull();
    const entries = [...block![1]!.matchAll(/settle\(/g)].length;
    expect(entries).toBe(4);
    // 全文件只有这一处 Promise.all，避免别处又悄悄加并发
    expect([...source.matchAll(/Promise\.all\(/g)].length).toBe(1);
  });

  it('「本页顶满上限 ⇒ 已截断」的判定接到了 buildStarmapGraph 的 pageTruncated', () => {
    expect(source).toContain('const pageTruncated =');
    for (const layer of ['l1', 'l2', 'l3']) {
      expect(source).toContain(`${layer}.items.length >= LAYER_PAGE_LIMITS.`);
    }
    expect(source).toContain('pageTruncated,');
    // 前端不读 BFF 回传字段（裁决：只按条数判断）
    expect(source.includes('applied_limit')).toBe(false);
  });
});

describe('buildStarmapGraph 的 pageTruncated 合并进 stats.truncated', () => {
  const one = { id: 'a', title: '甲方会议', body: 'b' };

  it('默认不截断', () => {
    const g = buildStarmapGraph({ l1: [one] });
    expect(g.stats.truncated).toBe(false);
  });

  it('pageTruncated=true 时即标注已截断（与撞节点上限同等对待）', () => {
    const g = buildStarmapGraph({ l1: [one], pageTruncated: true });
    expect(g.stats.truncated).toBe(true);
  });

  it('pageTruncated 不影响节点与统计本身', () => {
    const a = buildStarmapGraph({ l1: [one] });
    const b = buildStarmapGraph({ l1: [one], pageTruncated: true });
    expect(b.nodes.length).toBe(a.nodes.length);
    expect(b.stats.l1).toBe(a.stats.l1);
  });
});
