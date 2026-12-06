import { describe, expect, it } from 'vitest';

import { computeScene, formatSceneGap, formatSceneLine } from '../src/scene.js';

/**
 * 阶段 4 / P4-A：场合氛围的纯函数判据。
 *
 * 2026-11-27（用户 m01467）：注入行从「档位结论 + 行为指令」改成「距上一条多久」这条事实。
 * 档位仍然算、仍然可复算，但只进日志；注入面不再出现结论与指令。
 *
 * 钉住四件事：档位判据没坏、注入行只交事实、行 ≤60 字（共享 volatile 预算）、
 * 拿不到信息就不编（首轮与空输入都不给行）。
 */

describe('computeScene 档位判据（只进日志）', () => {
  it('长交付（多段 + 代码块 + 礼貌词）→ 收', () => {
    const text = [
      '麻烦您看一下这个发布流程，我这边已经跑了三轮门禁，结果如下：',
      '',
      '## 门禁结果',
      '- typecheck Δ=-28 PASS',
      '- 全量测试 3966 passed',
      '',
      '```bash',
      'node scripts/typecheck-gate.mjs',
      '```',
      '',
      '请确认是否可以全量推开，谢谢。',
    ].join('\n');
    const r = computeScene({ lastUserText: text, recentUserTexts: [text], gapMs: 5_000 });
    expect(r.tone).toBe('收');
  });

  it('短闲聊（短句 + emoji）→ 松', () => {
    const r = computeScene({ lastUserText: '在吗 😄', recentUserTexts: ['吃了吗', '在吗 😄'], gapMs: 30_000 });
    expect(r.tone).toBe('松');
  });

  it('节奏影响档位：同样一句话，1 分钟内 vs 1 小时后', () => {
    const text = '麻烦你看下这句，刚好。';
    const fast = computeScene({ lastUserText: text, recentUserTexts: [text], gapMs: 40_000 });
    const slow = computeScene({ lastUserText: text, recentUserTexts: [text], gapMs: 7_200_000 });
    expect(fast.signals.rhythm).toBe(0.2);
    expect(slow.signals.rhythm).toBe(0.8);
    expect(slow.signals.score! - fast.signals.score!).toBeCloseTo(0.09, 6);
    expect(slow.tone).not.toBe(fast.tone);
  });

  it('空输入 → 常（拿不到这一轮的话时不收紧也不放松）', () => {
    const r = computeScene({ lastUserText: '   ', recentUserTexts: [] });
    expect(r.tone).toBe('常');
  });
});

describe('注入行只交事实', () => {
  it('下发的是间隔，不是档位话术', () => {
    const r = computeScene({
      lastUserText: '在吗 😄',
      recentUserTexts: ['吃了吗', '在吗 😄'],
      gapMs: 42 * 60_000,
    });
    expect(r.line).toBe('距上一条 42 分钟');
    // 档位在日志里，不在注入行里。
    expect(r.tone).toBe('松');
    expect(r.line).not.toContain('闲聊');
    expect(r.line).not.toContain('接住');
  });

  it('注入行不带「场合：」这类结论性前缀', () => {
    const r = computeScene({ lastUserText: '看下这个', recentUserTexts: [], gapMs: 5 * 60_000 });
    expect(formatSceneLine(r)).toBe('距上一条 5 分钟');
  });

  it('首轮没有间隔信息 → 不给行（不凭空编一个节奏）', () => {
    const r = computeScene({ lastUserText: '在吗', recentUserTexts: [] });
    expect(r.line).toBe('');
    expect(formatSceneLine(r)).toBe('');
  });

  it('行 ≤60 字（与其它片段共享 volatile 预算）', () => {
    for (const gapMs of [60_000, 3_600_000, 86_400_000, 30 * 86_400_000]) {
      const r = computeScene({ lastUserText: '看下', recentUserTexts: [], gapMs });
      expect(r.line.length).toBeLessThanOrEqual(60);
    }
  });
});

describe('formatSceneGap', () => {
  it('分钟 / 小时 / 天三档', () => {
    expect(formatSceneGap(42 * 60_000)).toBe('距上一条 42 分钟');
    expect(formatSceneGap(3 * 3_600_000)).toBe('距上一条 3 小时');
    expect(formatSceneGap(2 * 86_400_000)).toBe('距上一条 2 天');
  });

  it('不足一分钟、无值、负值都给空串', () => {
    expect(formatSceneGap(30_000)).toBe('');
    expect(formatSceneGap(undefined)).toBe('');
    expect(formatSceneGap(-1)).toBe('');
  });
});
