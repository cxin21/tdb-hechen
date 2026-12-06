import { describe, it, expect } from "vitest";
import {
  DEFAULT_WRITE_POLICY,
  embeddingKeyFor,
  factChannelKeyFor,
  factRowsEnabled,
  supersessionEnabled,
  writeFactSetOf,
  writeFactsOf,
} from "./write-policy.js";
import type { WritePolicy } from "./write-policy.js";

/**
 * #134/#137 生产写面（W1 事实键 / W1-C 事实通道 / W2）契约：
 *  - 缺省（2026-11-21 起 = 全开档 channel）→ 主索引 embedding 键仍逐位返回内容（原文不动），
 *    事实走独立通道键（非空）；未传 policy 时按「关」处理（零行为变化）
 *  - replace 档：键 = 原文 + 分隔符 + **多条**事实（#137 从单 subject 扩到 facts[]）
 *  - channel 档（#137）：原文主索引**逐位不动**，事实走 factChannelKeyFor 的独立通道键
 *  - W2 开 → update/merge 旧行走「标记失效」
 */
describe("write-policy", () => {
  const replaceOn: WritePolicy = {
    factKey: { enabled: true, mode: "replace", separator: " | ", maxFactChars: 240 },
    supersession: { enabled: true },
  };
  const channelOn: WritePolicy = {
    factKey: { enabled: true, mode: "channel", separator: " | ", maxFactChars: 240, maxFacts: 5 },
    supersession: { enabled: false },
  };
  const memory = { metadata: { subject: "Instagram 粉丝数" } } as never;
  const multiFactMemory = {
    metadata: { facts: ["用户养了一只叫团子的猫", "用户住在杭州", "用户养了一只叫团子的猫"] },
  } as never;

  it("缺省策略 = 全开档：主索引键=原文（channel 档）、事实通道非空、supersession 开、factRows 开", () => {
    expect(embeddingKeyFor("我的粉丝涨到 1300 了", memory)).toBe("我的粉丝涨到 1300 了");
    // ★ 缺省 factKey 开但形态 = channel：主索引键必须逐位等于原文（#149 的 −2.2pp 只对 replace 档成立，
    //   这条断言就是「channel 档没有污染原文语义空间」的守护，别把它改成断言拼接后文本。
    expect(embeddingKeyFor("我的粉丝涨到 1300 了", memory, DEFAULT_WRITE_POLICY)).toBe("我的粉丝涨到 1300 了");
    // 未传 policy（调用方没配置）仍按「关」处理——生产恒传 cfg.write，缺省档由 DEFAULT_WRITE_POLICY
    // 与 config.ts loader 共同表达（config.write.test.ts 钉死两者同档）。
    expect(supersessionEnabled()).toBe(false);
    // 有读数按读数定（docs/long-session-bench.md §6：B 臂 100%/0%/1.0 vs A 臂 33.3%/100%/7.67）
    expect(supersessionEnabled(DEFAULT_WRITE_POLICY)).toBe(true);
    // 修复型项缺省开（用户 2026-11-21 指令）；回滚阀门仍是显式 false
    expect(DEFAULT_WRITE_POLICY.factKey.enabled).toBe(true);
    expect(DEFAULT_WRITE_POLICY.factKey.mode).toBe("channel");
    expect(factRowsEnabled(DEFAULT_WRITE_POLICY)).toBe(true);
    // channel 档 + 事实存在 → 事实通道键非空（否则写侧只建索引不写事实向量 = 空转）
    expect(factChannelKeyFor({ type: "work_fact" }, multiFactMemory, DEFAULT_WRITE_POLICY)).toBe(
      "用户养了一只叫团子的猫 | 用户住在杭州",
    );
    // 关掉就走回零行为（不建事实通道向量）
    const off: WritePolicy = { factKey: { enabled: false, separator: " | ", maxFactChars: 240 }, supersession: { enabled: true } };
    expect(factChannelKeyFor({ type: "work_fact" }, multiFactMemory, off)).toBe("");
  });

  it("replace 档：键=原文 + 多条事实（去重后拼接）；无事实时逐位原文", () => {
    expect(embeddingKeyFor("我的粉丝涨到 1300 了", memory, replaceOn)).toBe("我的粉丝涨到 1300 了 | Instagram 粉丝数");
    expect(embeddingKeyFor("原文", { metadata: {} } as never, replaceOn)).toBe("原文");
    expect(embeddingKeyFor("原文", multiFactMemory, replaceOn)).toBe(
      "原文 | 用户养了一只叫团子的猫 | 用户住在杭州",
    );
  });

  it("事实来源：metadata.facts 优先，metadata.subject 作为回退并参与去重", () => {
    expect(writeFactsOf(memory)).toEqual(["Instagram 粉丝数"]);
    expect(writeFactsOf({ metadata: { subject: "   " } } as never)).toEqual([]);
    expect(writeFactsOf(undefined)).toEqual([]);
    expect(writeFactsOf(multiFactMemory)).toEqual(["用户养了一只叫团子的猫", "用户住在杭州"]);
    expect(
      writeFactsOf({ metadata: { facts: ["用户住在杭州"], subject: "用户住在杭州" } } as never),
    ).toEqual(["用户住在杭州"]);
  });

  it("三元组：metadata.factTriples 只进 triples；includeTriples 时才展开成短语进键", () => {
    const m = { metadata: { factTriples: [{ subject: "用户", predicate: "住在", value: "杭州" }] } } as never;
    expect(writeFactSetOf(m)).toEqual({
      phrases: [],
      triples: [{ subject: "用户", predicate: "住在", value: "杭州" }],
    });
    expect(writeFactsOf(m)).toEqual([]);
    const withTriples: WritePolicy = {
      factKey: { ...channelOn.factKey, includeTriples: true },
      supersession: { enabled: false },
    };
    expect(factChannelKeyFor({ type: "episodic" }, m, withTriples)).toBe("用户 住在 杭州");
  });

  it("channel 档：原文主索引逐位不动；事实通道键只含事实", () => {
    expect(embeddingKeyFor("原文", multiFactMemory, channelOn)).toBe("原文");
    expect(factChannelKeyFor({ type: "episodic" }, multiFactMemory, channelOn)).toBe(
      "用户养了一只叫团子的猫 | 用户住在杭州",
    );
    expect(factChannelKeyFor({ type: "episodic" }, { metadata: {} } as never, channelOn)).toBe("");
  });

  it("channel 档 onlyForTypes：类型不在名单 → 通道退出（原文仍不受影响）", () => {
    const onlyWorkFact: WritePolicy = {
      factKey: { ...channelOn.factKey, onlyForTypes: ["work_fact"] },
      supersession: { enabled: false },
    };
    expect(factChannelKeyFor({ type: "work_fact" }, multiFactMemory, onlyWorkFact)).not.toBe("");
    expect(factChannelKeyFor({ type: "episodic" }, multiFactMemory, onlyWorkFact)).toBe("");
  });

  it("channel 档 maxFacts / maxFactChars 预算生效（噪声与超预算事实不进键）", () => {
    const capped: WritePolicy = {
      factKey: { ...channelOn.factKey, maxFacts: 1, maxFactChars: 12 },
      supersession: { enabled: false },
    };
    expect(factChannelKeyFor({ type: "episodic" }, multiFactMemory, capped)).toBe("用户养了一只叫团子的猫");
  });

  it("W2 开：supersession 生效", () => {
    expect(supersessionEnabled(replaceOn)).toBe(true);
  });
});
