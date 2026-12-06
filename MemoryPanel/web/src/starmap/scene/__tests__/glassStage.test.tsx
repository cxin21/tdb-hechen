/**
 * scene/__tests__/glassStage.test.tsx — D3 玻璃消费方的 DOM 契约。
 *
 * 契约（tokens.css:532-546 + discipline.test.ts A1–A6）说：玻璃只允许出现在进云态
 * （stage-star，画布已压到 opacity .22 / blur .6px）的右栏详情卡上；hub/cloud 一律实底。
 * 本文件把「允许」落成「实际出现」：stage-star 的 DOM 里 .glass 恰好 1 个，hub/cloud 为 0。
 *
 * 注意：vitest 环境是 node（vite.config.ts:36-38 environment:'node'），没有 jsdom，
 * 所以用 renderToStaticMarkup 取服务端渲染结果做结构断言（与 kit/__tests__/stage.test.tsx 同一范式）。
 * CloudSideCard 的取数在 useEffect 里，SSR 不执行 effect，因此不会发网络请求。
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import CloudSideCard from '../CloudSideCard';

const here = path.dirname(fileURLToPath(import.meta.url));
const starmapRoot = path.resolve(here, '..', '..');

/** 统计 DOM 里 class 属性恰好带 glass 这一段的元素个数（不吃 glassy 之类的子串） */
function countGlass(html: string): number {
  const hits = html.match(/class="[^"]*"/g) ?? [];
  return hits.filter((cls) => cls.slice(7, -1).split(/\s+/).includes('glass')).length;
}

const PROPS = {
  cloud: 'memory' as const,
  teamId: 'team-x',
  agentId: 'agent-x',
  blockId: null,
  memoryBlocks: [],
  onExit: () => {},
};

describe('D3 玻璃只有一个消费方，且只在 stage-star 出现', () => {
  it('stage-star：右栏详情卡挂 glass，且全 DOM 恰好 1 个', () => {
    const out = renderToStaticMarkup(
      <div className="starmap-root stage-star">
        <CloudSideCard {...PROPS} glassDetail />
      </div>,
    );
    expect(countGlass(out)).toBe(1);
    expect(out).toContain('stk-surface');
    /* 未选中星点时右栏是 detail-hint（CloudSideCard.tsx:404），玻璃挂的还是同一个 Surface */
    expect(out).toContain('detail-hint');
  });

  it('hub：零 glass，右栏仍是实底 Surface', () => {
    const out = renderToStaticMarkup(
      <div className="starmap-root stage-hub">
        <CloudSideCard {...PROPS} />
      </div>,
    );
    expect(countGlass(out)).toBe(0);
    expect(out).toContain('stk-surface');
  });

  it('cloud：零 glass，右栏仍是实底 Surface', () => {
    const out = renderToStaticMarkup(
      <div className="starmap-root stage-cloud">
        <CloudSideCard {...PROPS} />
      </div>,
    );
    expect(countGlass(out)).toBe(0);
    expect(out).toContain('stk-surface');
  });

  it('接线：StarmapLayout 进云分支按 stage 传 glassDetail，不写死 true', () => {
    const src = fs.readFileSync(path.join(starmapRoot, 'StarmapLayout.tsx'), 'utf8');
    expect(src).toContain('glassDetail={stage === \'stage-star\'}');
    expect(src).not.toContain('glassDetail={true}');
  });
});
