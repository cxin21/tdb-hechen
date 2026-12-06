import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 星图层不许再出现旧控制台的 chrome 类名（rowitem / sm-btn / sm-link / st-field）。
 * 这些类留一个就说明某个面还没搬完，而且它们自带填充块与 9px 大写小标签，
 * 与 DESIGN.md 的选中态语言（文字转实色 + 2px 层色短线）直接冲突。
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const starmapRoot = path.resolve(here, '..');
/** src 根：单壳路由、控制台布局与全局样式都在这层，壳层断言要跨目录读文件 */
const srcRoot = path.resolve(starmapRoot, '..');
const layoutPath = path.join(starmapRoot, 'StarmapLayout.tsx');
const cssPath = path.join(starmapRoot, 'theme', 'tokens.css');

function stripComments(src: string) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      if (name === '__tests__' || name === '__preview__') continue;
      walk(full, out);
    } else if (/\.(tsx|ts)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

const OLD_CLASSES = ['rowitem', 'sm-btn', 'sm-link', '"st-field"'];

describe('星图层没有旧 chrome 类名', () => {
  const files = walk(starmapRoot);

  it('扫到的文件足够多（防止 walk 走空导致假绿）', () => {
    expect(files.length).toBeGreaterThan(25);
  });

  it('任何 tsx/ts 里都不再出现 rowitem / sm-btn / sm-link / st-field', () => {
    const hits: string[] = [];
    for (const file of files) {
      const src = stripComments(fs.readFileSync(file, 'utf8'));
      for (const key of OLD_CLASSES) {
        if (src.includes(key)) hits.push(path.relative(starmapRoot, file) + ' -> ' + key);
      }
    }
    expect(hits).toEqual([]);
  });

  it('tokens.css 里对应的规则也删干净了', () => {
    const css = stripComments(fs.readFileSync(cssPath, 'utf8'));
    for (const sel of ['.sm-btn', '.rowitem', '.sm-link']) {
      expect(css.includes(sel)).toBe(false);
    }
  });

  it('星门列表用 kit Row，团队弹窗用 kit Dialog', () => {
    const src = stripComments(fs.readFileSync(layoutPath, 'utf8'));
    expect(src).toContain("from './kit'");
    expect(src).toContain('<Row');
    expect(src).toContain('<Dialog');
    expect(src).not.toContain('station-veil" data-testid="team-dialog"');
  });

  it('团队弹窗的字段与动作走 kit 类名', () => {
    const src = fs.readFileSync(layoutPath, 'utf8');
    expect(src).toContain('className="st-input"');
    expect(src).toContain('className="stk-btn is-ghost is-sm"');
  });

  it('作用域条用 kit ScopeBar，不再保留原生 select 包装组件', () => {
    const src = stripComments(fs.readFileSync(layoutPath, 'utf8'));
    expect(src).toContain('<ScopeBar');
    expect(src).toContain('ScopeBar');
    // 三个作用域下拉收敛成一个组件后，旧包装件必须删干净（noUnusedLocals 也会拦）
    expect(src).not.toContain('function SelectBox');
    expect(src).not.toContain('st-select-label');
  });

  it('删除团队走 kit Dialog 二次确认，不再调用 window.confirm', () => {
    const src = stripComments(fs.readFileSync(layoutPath, 'utf8'));
    expect(src).not.toContain('window.confirm');
    expect(src).toContain('openDeleteDlg');
    expect(src).toContain('deleteDlg');
    // 二次确认必须真的存在「确认删除」按钮，而不是点一次就删
    expect(src).toContain('确认删除');
  });

  it('单壳双向可达：/legacy 顶栏带回星图，/ 顶栏保留旧控制台', () => {
    const headerPath = path.join(srcRoot, 'layouts', 'GlobalHeader', 'index.tsx');
    const headerSrc = stripComments(fs.readFileSync(headerPath, 'utf8'));
    expect(headerSrc).toContain('回星图');
    expect(headerSrc).toContain("replace(/^\\/legacy/, '')");
    // 星图侧出口保留（顶栏那一个；抽屉里的重复入口已删）
    const layoutSrc = stripComments(fs.readFileSync(layoutPath, 'utf8'));
    expect(layoutSrc).toContain("nav('/legacy'");
  });

  it('星门与站内出口全部落在 /starmap 前缀下', () => {
    const layoutSrc = stripComments(fs.readFileSync(layoutPath, 'utf8'));
    // 六座星门的 path 原来是根级写法（'/memory' '/soul' …），星图退到 /starmap 后必须带上前缀
    for (const p of ['memory', 'soul', 'wiki', 'code', 'skills', 'team/members']) {
      expect(layoutSrc).toContain("path: '/starmap/" + p + "'");
    }
    // 设置抽屉不是星门，但同样是 /starmap 下的子路由
    expect(layoutSrc).toContain("nav('/starmap/settings')");
  });

  it("StarmapLayout 不再出现根级 nav('/')：收起抽屉回 /starmap", () => {
    const layoutSrc = stripComments(fs.readFileSync(layoutPath, 'utf8'));
    // nav('/') 现在落在神经元壳上：Esc / 收起 / 返回全景若还用 '/' 就会把人踢出星图
    expect(layoutSrc).not.toContain("nav('/')");
    expect(layoutSrc).toContain("nav('/starmap')");
    // 回旧控制台要先剥掉 /starmap 前缀，否则拼出 /legacy/starmap/memory 这种不存在的路径
    expect(layoutSrc).toContain("loc.pathname.replace(/^\\/starmap/, '')");
  });

  it('顶栏「回星图」落回 /starmap 子树：/legacy/soul → /starmap/soul，/legacy → /starmap', () => {
    const headerPath = path.join(srcRoot, 'layouts', 'GlobalHeader', 'index.tsx');
    const headerSrc = stripComments(fs.readFileSync(headerPath, 'utf8'));
    // 仍按 /legacy 前缀换算，但换算结果必须以 /starmap 开头，而不是被摘成根级路径
    expect(headerSrc).toContain("replace(/^\\/legacy/, '')");
    expect(headerSrc).toContain("'/starmap'");
    expect(headerSrc).toContain('/starmap${legacySub}');
    // 旧写法 `|| '/'` 会把 /guide 这类非星图路径也落到根级，回星图就掉进神经元壳
    expect(headerSrc).not.toContain("|| '/");
  });

  it('团队站内分段切换落在 /starmap/team/*，不会把人踢回旧控制台', () => {
    const teamPath = path.join(srcRoot, 'starmap', 'stations', 'TeamStation.tsx');
    const teamSrc = stripComments(fs.readFileSync(teamPath, 'utf8'));
    // 原来是根级 '/team/members' 等：星图退到 /starmap 后会被顶层 '*' 兜底转进 /legacy/team/*
    expect(teamSrc).toContain("'/starmap/team/api-keys'");
    expect(teamSrc).toContain("'/starmap/team/agents'");
    expect(teamSrc).toContain("'/starmap/team/members'");
  });
  it('/legacy 索引路由落 ChatMemoryPage，九个子路由仍在', () => {
    const routesPath = path.join(srcRoot, 'routes', 'index.tsx');
    const routesSrc = fs.readFileSync(routesPath, 'utf8');
    expect(routesSrc).toContain('{ index: true, element: <ChatMemoryPage /> }');
    for (const p of ['wiki', 'code', 'skills', 'memory', 'soul', 'team/members', 'team/agents', 'team/api-keys', 'settings']) {
      expect(routesSrc).toContain("{ path: '" + p + "'");
    }
  });

  it('index.css 不再用属性选择器从外部藏 tea Guide 遮罩', () => {
    const cssSrc = fs.readFileSync(path.join(srcRoot, 'index.css'), 'utf8');
    expect(cssSrc).not.toContain("[style*='z-index: 9999']");
    expect(cssSrc).not.toContain('.tea-overlay');
    // 自绘高亮层还得在
    expect(cssSrc).toContain('._guide-mask-block');
    // 关遮罩改到源头：Guide 的 showMask 属性
    const guideSrc = fs.readFileSync(path.join(srcRoot, 'layouts', 'OnboardingGuide.tsx'), 'utf8');
    expect(guideSrc).toContain('showMask={false}');
  });
});
