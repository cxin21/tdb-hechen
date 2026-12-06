import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * R22 收口：MemoryGraphView 的邻居扇出必须并发受限。
 *
 * 旧实现（MemoryGraphView.tsx:225-232）`items.slice(0, 60)` 后一次性
 * `Promise.all(nodes.map(...))` —— 60 个 /chat-memory/neighbors 同时在飞，
 * 吃掉面板 120/min 限速的一半（07-integration.md §4.1 遗留 #1）。
 *
 * 这里用源码契约守住三件事：
 *   1. 存在并发上限常量，且 <= 4；
 *   2. 没有「整批 map 直接进 Promise.all」的写法，唯一一处 Promise.all 只用于等 worker 收工；
 *   3. 覆盖节点集合不变（仍是前 60 条），失败仍走 catch 兜底（不因限流改变兜底语义）。
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const viewPath = path.resolve(here, '..', 'MemoryGraphView.tsx');

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
}

const source = stripComments(fs.readFileSync(viewPath, 'utf8'));

function num(pattern: RegExp, label: string): number {
  const m = pattern.exec(source);
  expect(m, `MemoryGraphView 缺少 ${label}`).not.toBeNull();
  return Number(m![1]);
}

describe('MemoryGraphView 邻居扇出并发（R22）', () => {
  it('存在并发上限常量且 <= 4', () => {
    const limit = num(/const\s+NEIGHBOR_CONCURRENCY\s*=\s*(\d+)\s*;/, 'NEIGHBOR_CONCURRENCY 常量');
    expect(limit, '并发上限必须 <= 4').toBeLessThanOrEqual(4);
    expect(limit, '并发上限必须 >= 1').toBeGreaterThanOrEqual(1);
  });

  it('不再把整批节点一次性塞进 Promise.all', () => {
    expect(source, '整批 nodes.map 一次性 Promise.all 的写法仍在').not.toMatch(
      /Promise\.all\(\s*nodes\.map/,
    );
    expect(source, 'items 直接整批扇出').not.toMatch(/Promise\.all\(\s*items/);
    const allCalls = source.match(/Promise\.all\(/g) ?? [];
    expect(allCalls.length, '只应保留等待 worker 收工的那一处 Promise.all').toBe(1);
    expect(source).toMatch(/await\s+Promise\.all\(\s*workers\s*\)/);
  });

  it('并发推进由 worker 池实现，且覆盖节点集合仍是前 60 条', () => {
    expect(source, '缺少 mapWithConcurrency 分批推进').toMatch(/mapWithConcurrency/);
    const cap = num(/const\s+NEIGHBOR_NODE_CAP\s*=\s*(\d+)\s*;/, 'NEIGHBOR_NODE_CAP 常量');
    expect(cap, '覆盖节点集合必须与改动前一致（60）').toBe(60);
    expect(source, 'neighbors 扇出仍用 slice(0, NEIGHBOR_NODE_CAP)').toMatch(
      /items\.slice\(0,\s*NEIGHBOR_NODE_CAP\)/,
    );
    expect(source, '不得留下 60 的字面量切片').not.toMatch(/slice\(0,\s*60\)/);
  });

  it('失败仍走既有 catch 兜底（单条失败不影响其它节点）', () => {
    expect(source, 'neighbors 调用必须保留 catch 兜底').toMatch(/\.catch\(\(\) => \(\{/);
    expect(source, '兜底为空邻接').toMatch(/neighbors:\s*\[\] as Array</);
  });
});
