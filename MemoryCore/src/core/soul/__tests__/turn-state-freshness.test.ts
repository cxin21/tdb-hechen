import { describe, expect, it } from 'vitest';

import { assembleTurnState } from '../turn-state-assembler.js';

/**
 * 2026-11-27（用户 m01467）：处境行的「时态」判据。
 *
 * 生产实测的两个真问题，都钉在这里：
 * 1) soul_agent_life 的三条 doings confidence 全打平，store 便退到 created_at 升序，
 *    于是两天前那句被装配成「现在：…」——这里钉「按 updated_at 取最新」。
 * 2) working 锚写侧恒 `session_id=""`，读侧传真 sessionId ⇒ 永不命中——这里钉「先真后空」的回退。
 *
 * 还有一条口径：时钟仍自称「现在」，但每一段必须带自己的时点；超出 stale 闸的不进。
 */

const NOW = '2026-11-27T14:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const TENANT = { teamId: 't1', userId: 'u1', agentId: 'a1' };

function hoursAgo(h: number): string {
  return new Date(NOW_MS - h * 3_600_000).toISOString();
}

function freshStore(overrides: Record<string, unknown> = {}) {
  return {
    readSoulState: async () => ({
      valence: 0.2,
      arousal: 0.3,
      baselineValence: 0.2,
      baselineArousal: 0.3,
      sampleCount: 5,
      updatedAt: NOW,
    }),
    readSoulMoodState: async () => null,
    listSoulGoals: async () => [],
    getSoulWorkingState: async () => null,
    listSoulAgentLife: async () => [],
    listSoulPersonRelations: async () => [],
    listSoulPersons: async () => [],
    listSoulPersonStates: async () => [],
    listSoulMoodEvents: async () => [],
    ...overrides,
  };
}

describe('处境行的时态（m01467）', () => {
  it('回落取 updated_at 最新的那条 doings，不取最旧的', async () => {
    const store = freshStore({
      listSoulAgentLife: async () => [
        { field: 'doings', statement: '按标准把六个文件过了一遍，找出11处问题', updated_at: hoursAgo(48) },
        { field: 'doings', statement: '刚提交并推送了代码', updated_at: hoursAgo(5) },
        { field: 'doings', statement: '做完了技能文档复核和 git 合并', updated_at: hoursAgo(2) },
      ],
    });
    const s = await assembleTurnState({ store, tenant: TENANT, now: NOW });
    expect(s.dynamicText).toContain('做完了技能文档复核和 git 合并');
    expect(s.dynamicText).not.toContain('按标准把六个文件过了一遍');
  });

  it('超过 stale 闸（72h）的「在做」不进处境行——过去的事不说成现状', async () => {
    const store = freshStore({
      listSoulAgentLife: async () => [
        { field: 'doings', statement: '按标准把六个文件过了一遍，找出11处问题', updated_at: hoursAgo(80) },
      ],
    });
    const s = await assembleTurnState({ store, tenant: TENANT, now: NOW });
    expect(s.dynamicText).not.toContain('在做');
    expect(s.dynamicText).toContain('现在：');
  });

  it('两小时前的事带年龄标签，十分钟前的不带', async () => {
    const older = await assembleTurnState({
      store: freshStore({
        listSoulAgentLife: async () => [{ field: 'doings', statement: '在把补丁对完', updated_at: hoursAgo(2) }],
      }),
      tenant: TENANT,
      now: NOW,
    });
    expect(older.dynamicText).toContain('在做：把补丁对完（约2小时前）');

    const fresh = await assembleTurnState({
      store: freshStore({
        listSoulAgentLife: async () => [
          { field: 'doings', statement: '在把补丁对完', updated_at: new Date(NOW_MS - 10 * 60_000).toISOString() },
        ],
      }),
      tenant: TENANT,
      now: NOW,
    });
    expect(fresh.dynamicText).toContain('在做：把补丁对完');
    expect(fresh.dynamicText).not.toContain('（约');
  });

  it('working 锚：真实 sessionId 查不到时回退空串那条 agent 级锚', async () => {
    const asked: Array<string | undefined> = [];
    const store = freshStore({
      getSoulWorkingState: async (_tenant: unknown, opts?: { sessionId?: string }) => {
        asked.push(opts?.sessionId);
        // 写侧恒写空串；真实 session 那条永远没有行。
        if (opts?.sessionId === '') {
          return { current_focus: '在做：中午前把目录交出去', updated_at: hoursAgo(1) };
        }
        return null;
      },
    });
    const s = await assembleTurnState({ store, tenant: TENANT, now: NOW, sessionId: 'sess-1' });
    expect(asked).toEqual(['sess-1', '']);
    expect(s.dynamicText).toContain('中午前把目录交出去');
  });

  it('关系事实不进处境行（静态关系不是「刚惦记着什么」）', async () => {
    const store = freshStore({
      listSoulPersonRelations: async () => [
        { subj_key: 'p_self', pred: '上级', obj_key: 'captain', obj_name: 'captain', direction: 'out', status: 'active' },
      ],
    });
    const s = await assembleTurnState({ store, tenant: TENANT, now: NOW });
    expect(s.dynamicText).not.toContain('captain');
    expect(s.dynamicText).toContain('现在：');
  });

  it('报点按口语 12 小时制：下午两点、八点多、十一点多', async () => {
    const at = async (h: number) => {
      const now = new Date(2026, 10, 27, h, 20, 0).toISOString();
      const s = await assembleTurnState({ store: freshStore(), tenant: TENANT, now });
      return s.dynamicText;
    };
    expect(await at(14)).toBe('现在：下午两点');
    expect(await at(15)).toBe('现在：下午三点');
    expect(await at(20)).toBe('现在：八点多');
    expect(await at(23)).toBe('现在：十一点多');
    expect(await at(0)).toBe('现在：凌晨十二点');
    expect(await at(2)).toBe('现在：凌晨两点');
    expect(await at(9)).toBe('现在：上午九点');
  });
});
