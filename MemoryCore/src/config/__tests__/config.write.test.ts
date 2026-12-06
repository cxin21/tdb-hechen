import { describe, it, expect } from "vitest";
import { parseConfig } from "../../config.js";

/**
 * #134 生产写面配置（memory.write）：
 *  - 缺省 = **全开档**（2026-11-21 用户拍板：修好的能力不再用「缺省关」表达未放量）：
 *    supersession 开（long-session-bench §6 正收益）、factKey 开但形态 = channel
 *    （#149 的 −2.2pp 只对 replace 档成立；channel 档原文主索引逐位不动）、factRows 开
 *    （无三元组时写侧自动退回整行粒度，零行为变化）
 *  - yaml 值生效；maxFactChars clamp ≥0；separator 空串回落默认
 */
describe("config: write（#134 写面策略）", () => {
  it("缺省 = 全开档（supersession 开 / factKey 开且 channel / factRows 开）", () => {
    const c = parseConfig({});
    expect(c.write.factKey).toEqual({
      enabled: true,
      // #137 + 2026-11-21：缺省形态 = channel（平行通道）。#149 的 −2.2pp 是 replace 档
      // （事实拼进主索引键）的读数；channel 档主索引逐位不动，负读数不成立。
      mode: "channel",
      separator: " | ",
      maxFactChars: 240,
      maxFacts: 5,
      includeTriples: true,
      onlyForTypes: [],
    });
    // #136：cardinalityGate 缺省 true（修复开启）；cardinalityDefault 缺省 single（保覆盖）
    // supersession 缺省开（读数见 docs/long-session-bench.md §6）
    expect(c.write.supersession).toEqual({ enabled: true, cardinalityGate: true, cardinalityDefault: "single" });
    // factRows 缺省开（有读数前也开；无三元组时写侧自动退回整行粒度）
    expect(c.write.factRows?.enabled).toBe(true);
  });

  it("yaml 值生效 + clamp", () => {
    const c = parseConfig({
      write: {
        factKey: { enabled: true, separator: "::", maxFactChars: -5 },
        supersession: { enabled: true },
      },
    });
    expect(c.write.factKey.enabled).toBe(true);
    expect(c.write.factKey.separator).toBe("::");
    expect(c.write.factKey.maxFactChars).toBe(0);
    expect(c.write.supersession.enabled).toBe(true);
  });

  it("#136 属性契约开关：cardinalityGate / cardinalityDefault 解析", () => {
    const off = parseConfig({ write: { supersession: { cardinalityGate: false } } }).write.supersession;
    expect(off.cardinalityGate).toBe(false);
    expect(off.cardinalityDefault).toBe("single");
    const strict = parseConfig({ write: { supersession: { cardinalityDefault: "multi" } } }).write.supersession;
    expect(strict.cardinalityDefault).toBe("multi");
    // 非法值回落缺省 single
    expect(parseConfig({ write: { supersession: { cardinalityDefault: "bogus" } } }).write.supersession.cardinalityDefault).toBe("single");
  });

  it("#137 factKey 通道形态 + maxFacts clamp + onlyForTypes 解析", () => {
    const ch = parseConfig({
      write: {
        factKey: {
          enabled: true,
          mode: "channel",
          maxFacts: 99,
          includeTriples: true,
          onlyForTypes: ["work_fact", "", "episodic"],
        },
      },
    }).write.factKey;
    expect(ch.mode).toBe("channel");
    expect(ch.maxFacts).toBe(12); // clamp 上界
    expect(ch.includeTriples).toBe(true);
    expect(ch.onlyForTypes).toEqual(["work_fact", "episodic"]);
    // 非法 mode → 回落缺省 channel（与 enabled 缺省开同档，不再回落 replace 这个显式档）
    expect(parseConfig({ write: { factKey: { mode: "bogus" } } }).write.factKey.mode).toBe("channel");
    // 显式 replace 仍生效（要复现 #149 的 −2.2pp 就读这一档）
    expect(parseConfig({ write: { factKey: { mode: "replace" } } }).write.factKey.mode).toBe("replace");
    // 0/负/非法 = 回落缺省 5（全仓一套语义，不再有"0=不限"分叉）
    expect(parseConfig({ write: { factKey: { maxFacts: 0 } } }).write.factKey.maxFacts).toBe(5);
    expect(parseConfig({ write: { factKey: { maxFacts: 3 } } }).write.factKey.maxFacts).toBe(3);
  });

  it("separator 保原样（前后空格保留）；空白串回落默认", () => {
    expect(parseConfig({ write: { factKey: { separator: " | " } } }).write.factKey.separator).toBe(" | ");
    expect(parseConfig({ write: { factKey: { separator: "" } } }).write.factKey.separator).toBe(" | ");
    expect(parseConfig({ write: { factKey: { separator: "   " } } }).write.factKey.separator).toBe(" | ");
  });

  // #146（事实行粒度）：factRows 缺省开；无三元组时写侧自动退回整行粒度
  it("#146 factRows 缺省开启，不注入 maxFacts（留空交给写侧回落 factKey.maxFacts）", () => {
    const fr = parseConfig({}).write.factRows;
    expect(fr?.enabled).toBe(true);
    // 缺省不发 maxFacts：写侧 factRowOptionsOf 才能回落 factKey.maxFacts（配置不越权改语义）
    expect(fr?.maxFacts).toBeUndefined();
  });

  it("#146 factRows yaml 生效 + maxFacts 同一套 clamp", () => {
    const on = parseConfig({ write: { factRows: { enabled: true } } }).write.factRows;
    expect(on?.enabled).toBe(true);
    expect(on?.maxFacts).toBeUndefined();
    // clamp 与 extraction.facts.maxFacts / factKey.maxFacts 同一套（0/负/非法 → 5；>12 → 12）
    expect(parseConfig({ write: { factRows: { enabled: true, maxFacts: 3 } } }).write.factRows?.maxFacts).toBe(3);
    expect(parseConfig({ write: { factRows: { enabled: true, maxFacts: 99 } } }).write.factRows?.maxFacts).toBe(12);
    expect(parseConfig({ write: { factRows: { enabled: true, maxFacts: 0 } } }).write.factRows?.maxFacts).toBe(5);
    expect(parseConfig({ write: { factRows: { enabled: true, maxFacts: -2 } } }).write.factRows?.maxFacts).toBe(5);
  });

  it("#146 factRows 非法/未知值不报错，回落到缺省开", () => {
    // 非对象 / 字符串 / 未知字段：一律安全回落（不抛），回落到当前缺省档 = 开
    expect(parseConfig({ write: { factRows: "bogus" } }).write.factRows?.enabled).toBe(true);
    expect(parseConfig({ write: { factRows: { enabled: "yes" } } }).write.factRows?.enabled).toBe(true);
    expect(parseConfig({ write: { factRows: { enabled: 1, whatever: true } } }).write.factRows?.enabled).toBe(true);
    // 显式关仍然生效（回滚阀门）
    expect(parseConfig({ write: { factRows: { enabled: false } } }).write.factRows?.enabled).toBe(false);
    expect(parseConfig({ write: { factKey: { enabled: false } } }).write.factKey.enabled).toBe(false);
  });
});
