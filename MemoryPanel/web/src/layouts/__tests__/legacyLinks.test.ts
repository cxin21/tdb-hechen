import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  isLegacyPath,
  legacyHashToConsolePath,
  stripLegacyPrefix,
  toLegacyPath,
} from '../legacyLinks';

/**
 * 回归锁：t12 —— /legacy/<子页> 曾被 ConsoleLayout 的旧 hash 兼容 effect
 * 翻译回星图壳，旧控制台只剩首页可达（D1 双向可达被打断）。这里锁三件事：
 * 1. 映射一律产出 /legacy 前缀（任何根级结果都会重新引发抢壳）；
 * 2. 控制台子树内的路径经 stripLegacyPrefix 后能对上九页，侧栏高亮不回落 wiki；
 * 3. 旧根级 hash（#/chat_memory 等）仍能翻译到 /legacy/<页>。
 */

const CONSOLE_PAGES = [
  '/legacy/wiki',
  '/legacy/code',
  '/legacy/skills',
  '/legacy/memory',
  '/legacy/soul',
  '/legacy/team/members',
  '/legacy/team/agents',
  '/legacy/team/api-keys',
  '/legacy/settings',
];

describe('isLegacyPath / stripLegacyPrefix', () => {
  it('只在 /legacy 子树里为真', () => {
    expect(isLegacyPath('/legacy')).toBe(true);
    expect(isLegacyPath('/legacy/soul')).toBe(true);
    expect(isLegacyPath('/soul')).toBe(false);
    expect(isLegacyPath('/legacyx')).toBe(false);
    expect(isLegacyPath('/')).toBe(false);
  });

  it('剥前缀后可对上九页根级路径，且九页全在子树判定内', () => {
    for (const page of CONSOLE_PAGES) {
      expect(isLegacyPath(page)).toBe(true);
      expect(stripLegacyPrefix(page)).toMatch(/^\/(wiki|code|skills|memory|soul|team\/|settings)/);
    }
    expect(stripLegacyPrefix('/legacy')).toBe('/');
    expect(stripLegacyPrefix('/soul')).toBe('/soul');
  });
});

describe('toLegacyPath', () => {
  it('补前缀且幂等', () => {
    expect(toLegacyPath('/soul')).toBe('/legacy/soul');
    expect(toLegacyPath('soul')).toBe('/legacy/soul');
    expect(toLegacyPath('/legacy/soul')).toBe('/legacy/soul');
  });
});

describe('legacyHashToConsolePath', () => {
  it('旧根级 hash 翻译成 /legacy 子页', () => {
    expect(legacyHashToConsolePath('#/chat_memory')).toBe('/legacy/memory');
    expect(legacyHashToConsolePath('#/memory')).toBe('/legacy/memory');
    expect(legacyHashToConsolePath('#/soul')).toBe('/legacy/soul');
    expect(legacyHashToConsolePath('#/skills')).toBe('/legacy/skills');
    expect(legacyHashToConsolePath('#/skill')).toBe('/legacy/skills');
    expect(legacyHashToConsolePath('#/team/members')).toBe('/legacy/team/members');
    expect(legacyHashToConsolePath('#/api_keys')).toBe('/legacy/team/api-keys');
    expect(legacyHashToConsolePath('#/settings')).toBe('/legacy/settings');
  });

  it('绝不产出根级路径（产出根级就会把 /legacy/<子页> 抢回星图壳）', () => {
    const hashes = ['#/chat_memory', '#/soul', '#/wiki', '#/code', '#/team/agents', '#/legacy/soul'];
    for (const hash of hashes) {
      const target = legacyHashToConsolePath(hash);
      expect(target === null || target.startsWith('/legacy/')).toBe(true);
    }
  });

  it('控制台子树内的 hash 映射回自身（故不会触发跳转）', () => {
    for (const page of CONSOLE_PAGES) {
      expect(legacyHashToConsolePath('#' + page)).toBe(page);
    }
  });

  it('退役页与未知 hash 返回 null，交回星图', () => {
    expect(legacyHashToConsolePath('#/guide')).toBeNull();
    expect(legacyHashToConsolePath('#/workbench')).toBeNull();
    expect(legacyHashToConsolePath('#/llm-provider')).toBeNull();
    expect(legacyHashToConsolePath('#/legacy')).toBeNull();
    expect(legacyHashToConsolePath('#/__blank__')).toBeNull();
    expect(legacyHashToConsolePath('')).toBeNull();
  });
});

/* ===== 源码级回归：兼容逻辑只在控制台子树之外生效 ===== */

const here = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(here, '..', '..');

function readSrc(...segments: string[]): string {
  return fs.readFileSync(path.join(srcRoot, ...segments), 'utf8');
}

describe('ConsoleLayout 不再自己抢 /legacy 子树', () => {
  const src = readSrc('layouts', 'ConsoleLayout.tsx');

  it('没有挂载期把 hash 翻译成根级路径的 effect', () => {
    // 事故形态：本地 legacyHashToPath() + 挂载 effect 里 navigate(根级路径)
    expect(src).not.toContain('window.location.hash');
    expect(src).not.toContain('legacyHashToPath');
  });

  it('九页路径在 /legacy 子树里补前缀，别处不补', () => {
    expect(src).toContain('isLegacyPath(location.pathname) ? toLegacyPath(path) : path');
  });

  it('侧栏高亮先剥前缀再比对', () => {
    expect(src).toContain('stripLegacyPrefix(location.pathname)');
  });
});

describe('路由兜底经 LegacyHashRedirect 兼容旧 hash', () => {
  const routesSrc = readSrc('routes', 'index.tsx');
  const layoutSrc = readSrc('starmap', 'StarmapLayout.tsx');

  it('顶层 * 兜底交给 LegacyHashRedirect', () => {
    expect(routesSrc).toContain('<LegacyHashRedirect />');
    expect(routesSrc).toContain("from '@/layouts/LegacyHashRedirect'");
  });

  it('星图壳不带 * 子路由（抽屉不打开时兜底元素不会挂载）', () => {
    // 事故形态：把兜底挂在星图壳的 '*' 子路由里 —— StarmapLayout 只在站台抽屉打开时
    // 渲染 <Outlet />，未知子路径下抽屉不存在，兜底元素永不挂载，旧链 #/chat_memory 无反应。
    const shellStart = routesSrc.indexOf("path: '/'");
    const shell = routesSrc.slice(shellStart, routesSrc.indexOf("path: '/legacy'", shellStart));
    expect(shell).toContain('StarmapLayout');
    expect(shell).not.toContain("path: '*'");
    // 前提断言：抽屉确实是有条件渲染的，否则上面的注释就成了空话
    expect(layoutSrc).toContain('{activeStation ? (');
    expect(layoutSrc).toContain('<Outlet />');
  });

  it('/legacy 壳不带 * 子路由（控制台子树内不会再被兜底带走）', () => {
    const from = routesSrc.indexOf("path: '/legacy'");
    const legacyShell = routesSrc.slice(from, routesSrc.indexOf('/* 顶层兜底', from));
    expect(legacyShell).toContain('ConsoleLayout');
    expect(legacyShell).not.toContain("path: '*'");
  });
});
