import {describe, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

/**
 * 模块点亮契约（用户要求：「所有内容按各自的模块点亮神经元网络」）。
 *
 * 背景：参考仓原本在进入模块 / 记忆层级时用
 *   .stage-module .network-canvas, .stage-note .network-canvas { opacity: .22; filter: blur(.6px); }
 * 把整张网络压成背景，导致点开水母后「中间的神经元网络像是被去掉了」。
 * 现在改为：网络始终可见，由画布按当前舞台点亮对应模块的全部内容（记忆层点亮选中项与其一跳邻居）。
 */
const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, '..', p), 'utf8');
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const css = read('neural.css');
const canvas = read('NetworkCanvas.jsx');
const home = read('Home.jsx');

describe('模块点亮：网络不再被压成背景', () => {
  it('neural.css 不再把 .network-canvas 压到 .22 或加 blur', () => {
    const body = stripComments(css);
    expect(body).not.toMatch(/\.stage-module \.network-canvas[^{]*\{[^}]*opacity:\s*\.22/);
    expect(body).not.toMatch(/\.network-canvas[^{]*\{[^}]*filter:\s*blur/);
  });

  it('模块层与记忆层仍各自给出可见的透明度，且都不是 .22', () => {
    const moduleRule = css.match(/\.stage-module \.network-canvas\s*\{[^}]*\}/);
    const noteRule = css.match(/\.stage-note \.network-canvas\s*\{[^}]*\}/);
    expect(moduleRule).toBeTruthy();
    expect(noteRule).toBeTruthy();
    for (const rule of [moduleRule![0], noteRule![0]]) {
      const m = rule.match(/opacity:\s*([\d.]+)/);
      expect(m).toBeTruthy();
      expect(Number(m![1])).toBeGreaterThanOrEqual(0.7);
    }
  });

  it('画布从 graph 引入 MODULES 并按舞台计算点亮集合', () => {
    // 节点构成本体后还要按所属模块分摊，导入里多一个 moduleOf
    expect(canvas).toMatch(/import \{KINDS, MODULES(, moduleOf)?\} from '\.\/graph'/);
    expect(canvas).toMatch(/litFor/);
    // 模块层点亮：该模块 kind 的全部节点 + 所属目录 + 核心
    expect(canvas).toMatch(/n\.kind === m\.kind/);
    expect(canvas).toMatch(/if \(m\.folder\) set\.add\(m\.folder\)/);
    // 记忆层点亮：选中项及其一跳邻居
    expect(canvas).toMatch(/l\.a === sel/);
  });

  it('点亮集合按 stage/mod/sel 缓存，不在每帧重算', () => {
    expect(canvas).toMatch(/litKeyNow/);
    expect(canvas).toMatch(/if \(litKeyNow !== litKey\)/);
  });

  it('节点 / 连线 / 脉冲都读点亮集合，未点亮的才降透明度', () => {
    expect(canvas).toMatch(/const on = lit \?/);
    expect(canvas).toMatch(/lit \? \{\.\}|\.32|lit \? \.32/);
  });

  it('Home 把选中项写进 live.current，画布才拿得到 sel', () => {
    expect(stripComments(home)).toMatch(/Object\.assign\(live\.current, \{stage, mod, sel,/);
  });

  it('参考仓装饰一个都没删（光球 / 光晕 / 尘粒 / 弥散底 / 粒子迸发）', () => {
    expect(home).toMatch(/className="stage-bg"/);
    expect(home).toMatch(/className="orb-halo"/);
    expect(home).toMatch(/className="orb-dust"/);
    expect(canvas).toMatch(/const sparks = Array\.from\(\{length: 90\}/);
  });
});
