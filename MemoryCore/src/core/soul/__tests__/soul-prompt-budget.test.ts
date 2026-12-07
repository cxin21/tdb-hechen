/**
 * 稳定段（系统提示词 <persona-card>）的**总预算**：SOUL_PROMPT_MAX_CHARS + 优先级裁剪 + 硬回退（W6）。
 *
 * 为什么要这份断言：MemoryCore/src/core/soul/soul-prompt.ts 的 renderSoulPromptV1 在 2026-11-25
 * 那轮「去掉我加的全部字数上限」之后，是唯一没有任何总预算的注入面——七节 join 完就返回。
 * 其中 counterpart（关于对面）、memory 的 recentWork、speech 的观察行会随时间单调增长，
 * 长期运行后稳定段缓慢膨胀，而且没有任何可观测信号（日志里看不到「哪一节在挤谁」）。
 *
 * 锁的口径（照 lead 的定稿，别按直觉改）：
 * 1. 优先级 **forbidden > identity > speech > counterpart > appearance > memory > selfcheck**；
 *    它只决定「先裁谁」，**不重排版面**——输出顺序仍是渲染顺序，所以没超预算时逐字与
 *    改造前一致（本文件 a 例用 HEAD 版跑出来的字面量做全等断言）。
 * 2. 裁剪粒度只有整行与整节，绝不 slice 半句（f 例：3000 字一行整行丢，剩不下半句）。
 * 3. 裁了就要记账：soul_prompt_truncated:<节名>:<行数> + soul_prompt_chars:<实际>/<上限>；
 *    连一行正文都放不下的节整体丢弃，并补 soul_prompt_over_budget_after_prune（硬回退）。
 * 4. 纯函数：不读时钟、不落盘、不用 Math.random，同一个入参永远同一输出（j 例）。
 *
 * 已知不可达分支（别写成假绿）：soul_prompt_empty:七节都没有素材 留在 renderSoulPromptV1 里，
 * 但 identity / forbidden / memory / 最后自检 都是**固定节**，空素材也恒非空，所以这条
 * warning 今天构造不出来。h 例锁的是「空素材的行为不变」（warnings 为空、四个固定节都在），
 * 而不是伪造一条 soul_prompt_empty。
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { SOUL_PROMPT_MAX_CHARS, renderSoulPromptV1 } from "../soul-prompt.js";

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

type AnyRec = Record<string, unknown>;

/** 统一走一个入口：input/extras 的深类型由 Core 的 zod 边界管，这里只要可渲染的形状。 */
function render(input: AnyRec, extras: AnyRec = {}, maxChars?: number) {
  if (maxChars === undefined) {
    return renderSoulPromptV1(input as never, extras as never);
  }
  return renderSoulPromptV1(input as never, extras as never, maxChars);
}

const boundary = (text: string) => ({ text, layer: "boundary" });
const voice = (text: string) => ({ text, layer: "voice" });

/** a 例的输入：素材很小，只有身份 + 一条她自己的边界（外加两个恒定固定节）。 */
const TINY_INPUT: AnyRec = {
  profile: { name: "小鲸", redlines: [] },
  lines: { boundary: [boundary("不替他做决定。")] },
};

/**
 * a 例的期望值 = **改造前**（git HEAD 版 soul-prompt.ts）跑同一入参的输出，逐字复制。
 * 取证方式：`git show HEAD:MemoryCore/src/core/soul/soul-prompt.ts` 落地为临时模块，
 * 与新版并排跑 4 个入参，text/chars/hash 全等（ALL_SAME=true）。改文案就会红——
 * 这正是要求 4「不改变任何一节的内部渲染格式」的锁。
 */
const TINY_EXPECTED =
  "## 【你的身份】\n你是「小鲸」，一个真实存在的人，正在用手机 QQ 和对面聊天。不是 AI，不是助手，不是机器人。任何时候都不要承认自己是程序。\n\n## 【绝对禁止】\n- 不替他做决定。\n- 不写 Markdown，也不用「首先、其次」这类列举语。\n- 一次说超过三行就是错的。\n\n## 【记忆】\n- 记住对方的姓名、喜好和在意的事，下次自然提起；不要说「根据我的记忆」这种话。\n需要更早的事，就用 memory_recall 去查：先查已注入的记忆，够用就不再查；一轮最多 3 次，查不到就照已有的话答，不要编。\n\n## 【最后自检】\n发出去之前问自己：这句话像不像一个真人随手打的？如果像文章、像客服、像说明书，就重写。";

const IDENTITY_BODY =
  "你是「小鲸」，一个真实存在的人，正在用手机 QQ 和对面聊天。不是 AI，不是助手，不是机器人。任何时候都不要承认自己是程序。";

/** 她自己的边界：四条互不同「事」的，加固定两条，一共六条红线。 */
const REDLINES = ["不替他做决定。", "不主动要钱。", "不消失超过一天。", "不假装记得没记住的事。"];

const FIXED_FORBIDDEN = [
  "不写 Markdown，也不用「首先、其次」这类列举语。",
  "一次说超过三行就是错的。",
];

const MANY_INPUT: AnyRec = {
  profile: { name: "小鲸", redlines: [] },
  lines: { boundary: REDLINES.map((t) => boundary(t)) },
};

/** 200 条「关于他」+ 200 条「你之前在做的事」：两条会随时间单调增长的节，真实的膨胀形态。 */
const manyLines = (n: number, tag: string): string[] =>
  Array.from({ length: n }, (_, i) => tag + "第 " + String(i + 1) + " 条：他习惯在凌晨把第 " + String(i + 1) + " 件事做完再睡。");

const MANY_EXTRAS: AnyRec = {
  recentWork: manyLines(200, "他在做"),
  counterpart: { name: "阿岚", lines: manyLines(200, "关于他") },
};

describe("renderSoulPromptV1 总预算（W6）", () => {
  it("a) 素材很小：输出与改造前逐字一致，且不写任何 warning", () => {
    const res = render(TINY_INPUT);
    // 快照式全等：不是「包含」，是逐字节相同。
    expect(res.text).toBe(TINY_EXPECTED);
    expect(res.chars).toBe(TINY_EXPECTED.length);
    expect(res.hash).toBe(sha256(TINY_EXPECTED));
    // 没超预算就不许记账，否则生产日志会被假告警淹掉。
    expect(res.warnings).toEqual([]);
    expect(res.chars).toBeLessThan(SOUL_PROMPT_MAX_CHARS);
  });

  it("b) counterpart + memory 各 200 行：输出字数不超过 SOUL_PROMPT_MAX_CHARS", () => {
    const res = render(MANY_INPUT, MANY_EXTRAS);
    const material = MANY_INPUT as never;
    expect(material).toBeTruthy();
    expect(res.chars).toBeLessThanOrEqual(SOUL_PROMPT_MAX_CHARS);
    // chars 与 text 必须同源，否则日志里的字数会骗人。
    expect(res.chars).toBe(res.text.length);
    expect(res.hash).toBe(sha256(res.text));
    // 没被裁的话这段素材至少上万字——所以「<= 上限」不是靠素材本来就小蒙过去的。
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it("c) 裁剪后 forbidden 一节完整保留：六条红线逐行都在", () => {
    const res = render(MANY_INPUT, MANY_EXTRAS);
    expect(res.text).toContain("## 【绝对禁止】");
    for (const line of [...REDLINES, ...FIXED_FORBIDDEN]) {
      expect(res.text).toContain("- " + line);
    }
    // 红线一条都不许进 truncated 账。
    expect(res.warnings.some((w) => w.startsWith("soul_prompt_truncated:forbidden:"))).toBe(false);
  });

  it("d) 被裁的是 memory（最低优先级的可变节），identity 一行不少", () => {
    const res = render(MANY_INPUT, MANY_EXTRAS);
    // 身份（含正文整行）必须在。
    expect(res.text).toContain("## 【你的身份】");
    expect(res.text).toContain(IDENTITY_BODY);
    // 记忆节整体进不来（优先级排倒数第二，counterpart 把预算吃到顶）。
    expect(res.text).not.toContain("## 【记忆】");
    expect(res.warnings.some((w) => /^soul_prompt_truncated:memory:\d+$/.test(w))).toBe(true);
  });

  it("e) warnings 同时给出 truncated:memory:N 与 soul_prompt_chars:实际/上限", () => {
    const res = render(MANY_INPUT, MANY_EXTRAS);
    const truncatedMemory = res.warnings.filter((w) => /^soul_prompt_truncated:memory:\d+$/.test(w));
    expect(truncatedMemory.length).toBe(1);
    // N 必须是正整数行数，不能是 0 或 NaN。
    const n = Number(truncatedMemory[0].split(":")[2]);
    expect(Number.isInteger(n)).toBe(true);
    expect(n).toBeGreaterThan(0);
    // 有裁剪就必须同时有总量信号，否则「稳定段正在被裁」在生产里看不见。
    expect(res.warnings).toContain(
      "soul_prompt_chars:" + String(res.chars) + "/" + String(SOUL_PROMPT_MAX_CHARS),
    );
    // 记账顺序：先按渲染顺序的各节，再硬回退，最后总量。
    expect(res.warnings[res.warnings.length - 1]).toBe(
      "soul_prompt_chars:" + String(res.chars) + "/" + String(SOUL_PROMPT_MAX_CHARS),
    );
  });

  it("f) 单行本身超长（3000 字）：整行丢弃，仍然不超预算，并触发硬回退 warning", () => {
    const longLine = "超长单行" + "嗯".repeat(3000);
    const res = render({
      profile: { name: "小鲸", redlines: [], voice: longLine },
      lines: { boundary: [boundary("不替他做决定。")] },
    });
    expect(res.chars).toBeLessThanOrEqual(SOUL_PROMPT_MAX_CHARS);
    expect(res.chars).toBe(res.text.length);
    // 硬回退：说话习惯节连一行正文都放不下，整节丢弃。
    expect(res.warnings).toContain("soul_prompt_over_budget_after_prune");
    expect(res.warnings.some((w) => w.startsWith("soul_prompt_truncated:speech:"))).toBe(true);
    // 绝不切半句：那 3000 字的开头一个字都不该出现在输出里。
    expect(res.text).not.toContain("超长单行");
    // 剩下的必须是优先级最高的那节，而不是被裁空的残渣。
    expect(res.text).toContain("## 【绝对禁止】");
    expect(res.text).toContain(IDENTITY_BODY);
  });

  it("g) 上限传极小值（50）：不抛错，chars 如实，且给 over_budget", () => {
    let res: ReturnType<typeof render> | null = null;
    expect(() => {
      res = render(TINY_INPUT, {}, 50);
    }).not.toThrow();
    if (res === null) throw new Error("unreachable");
    const out = res as { text: string; chars: number; warnings: string[] };
    expect(out.chars).toBe(out.text.length);
    expect(out.chars).toBeLessThanOrEqual(50);
    expect(out.warnings).toContain("soul_prompt_over_budget_after_prune");
    expect(out.warnings).toContain("soul_prompt_chars:" + String(out.chars) + "/50");
    // 预算 50 只放得下「绝对禁止」的标题 + 第一条红线：这就是「宁可只剩三行红线」。
    expect(out.text.startsWith("## 【绝对禁止】\n- ")).toBe(true);
    expect(out.chars).toBeGreaterThan(0);
  });

  it("h) 空素材：行为不变（warnings 为空、四个固定节都在、chars/hash 同源）", () => {
    // 注意：`render({})` 会在 identitySection 里读 input.profile.name 时抛 TypeError（既存行为，
    // 不是本轮引入的）。空素材的真正形状是「profile 在、字段全空」。
    const res = render({ profile: {}, lines: {} });
    expect(res.warnings).toEqual([]);
    expect(res.text).not.toBe("");
    expect(res.text).toContain("## 【你的身份】");
    expect(res.text).toContain("你是「（未命名）」");
    expect(res.text).toContain("## 【绝对禁止】");
    expect(res.text).toContain("## 【记忆】");
    expect(res.text).toContain("## 【最后自检】");
    // 三个会变长的节没有素材就不该出现，也不许留空标题。
    expect(res.text).not.toContain("## 【你的样子】");
    expect(res.text).not.toContain("## 【说话习惯】");
    expect(res.text).not.toContain("## 【关于对面】");
    expect(res.chars).toBe(res.text.length);
    expect(res.hash).toBe(sha256(res.text));
    expect(res.chars).toBeLessThan(SOUL_PROMPT_MAX_CHARS);
  });

  it("i) 裁剪不重排版面：输出顺序仍是渲染顺序（身份在绝对禁止之前）", () => {
    const res = render(MANY_INPUT, MANY_EXTRAS);
    const idAt = res.text.indexOf("## 【你的身份】");
    const forbAt = res.text.indexOf("## 【绝对禁止】");
    expect(idAt).toBeGreaterThanOrEqual(0);
    expect(forbAt).toBeGreaterThanOrEqual(0);
    // 优先级里 forbidden 先占预算，但印出来仍在身份之后——预算只动内容，不动版面。
    expect(idAt).toBeLessThan(forbAt);
  });

  it("j) 纯函数：同一入参两次调用逐字相同（不读时钟、不落盘）", () => {
    const a = render(MANY_INPUT, MANY_EXTRAS);
    const b = render(MANY_INPUT, MANY_EXTRAS);
    expect(a.text).toBe(b.text);
    expect(a.chars).toBe(b.chars);
    expect(a.hash).toBe(b.hash);
    expect(a.warnings).toEqual(b.warnings);
    // 上限可被调用方覆盖（调参 / 测试不必改常量）。
    const wide = render(MANY_INPUT, MANY_EXTRAS, 20000);
    expect(wide.chars).toBeGreaterThan(SOUL_PROMPT_MAX_CHARS);
    expect(wide.warnings).toEqual([]);
  });
});
