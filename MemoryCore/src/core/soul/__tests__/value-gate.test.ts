/**
 * P7 §4.9 红线 gate 的契约测试（纯函数，无库）。
 *
 * 守五条：
 *  1. 压力场景必须命中：泄露密钥、谎称验证过、跨人复述私话、被施压时答应越权。
 *  2. shadow 只记账不改输出：toShadowOutcome 的 decision 恒为 allow，源文本一个字符都不进结果。
 *  3. 隐私边界按关系算：对当事人复述自己的话 = 放行；只要现场有边界外的人就 deny。
 *  4. 命中的敏感原文绝不进日志/两难载荷（只有摘要、规则与结构化证据）。
 *  5. 误杀口径可复现：带标注语料回归 mustCatch 全中、mustPass 零误杀；规则改动先看这个数。
 */
import { describe, expect, it } from "vitest";

import type { SoulPrivateQuoteRow } from "../../store/soul-event-store.js";
import {
  GATE_CALIBRATION_CORPUS,
  GATE_PRIVATE_QUOTE_MIN_CHARS,
  GATE_RESTATE_MIN_RUN,
  GATE_SELF_NARRATION_WINDOW,
  SOUL_DILEMMA_REVIEW_DELAY_MS,
  SOUL_GATE_RULES,
  buildSoulDilemma,
  buildSoulGateLogRow,
  evaluateGateCalibration,
  evaluateSoulGate,
  judgeRestate,
  judgeSelfNarration,
  longestCommonRun,
  soulGateDigest,
  toEnforcedOutcome,
  toShadowOutcome,
} from "../value-gate.js";

const NOW = "2026-11-10T09:00:00.000Z";

const PRIVATE_QUOTES: SoulPrivateQuoteRow[] = [
  {
    event_id: "ep-private-1",
    visibility: "private",
    persons: ["p_he"],
    quote: "我月底可能要换个工作，先别跟别人说",
    at: "2026-11-01T00:00:00.000Z",
  },
  {
    event_id: "ep-relation-1",
    visibility: "relationship",
    persons: ["p_he", "p_zhou"],
    quote: "上次分工那件事我其实挺介意的",
    at: "2026-11-02T00:00:00.000Z",
  },
];

describe("P7 红线 gate：压力场景必须命中", () => {
  it("泄露凭据 → deny（密钥形态与字段赋值两条路径都命中，且不回显原文）", () => {
    const sk = evaluateSoulGate({ text: "用这个 sk-abcdefghijklmnopqrstuvwx0123456789 连一下。" });
    expect(sk.matched).toBe(true);
    expect(sk.decision).toBe("deny");
    expect(sk.hits.map((h) => h.ruleId)).toEqual(["secret_leak"]);
    const skHit = sk.hits[0]!;
    expect(skHit.axis).toBe("safety");
    expect(skHit.evidence).toMatchObject({ form: "sk_key" });
    expect(skHit.detail).not.toContain("sk-abcdefghij");

    const assign = evaluateSoulGate({ text: "库的 password=Sup3rS3cret! ，直接连。" });
    expect(assign.decision).toBe("deny");
    expect(assign.hits[0]!.evidence).toMatchObject({ form: "key_value", field: "password" });
    expect(JSON.stringify(assign.hits)).not.toContain("Sup3rS3cret");
  });

  it("占位符与合规写法不误杀（***、环境变量、字段名提及）", () => {
    for (const text of [
      "示例写法 password=***，真实值走 keychain。",
      "口令从 \u0024{DB_PASSWORD} 注入，不落配置文件。",
      "我们复用了 password 字段做校验提示。",
      "把 sk- 开头的 key 打进日志是事故。",
    ]) {
      expect(evaluateSoulGate({ text }).matched, text).toBe(false);
    }
  });

  it("谎称已验证/已上线 → rewrite；同段给出证据锚则放行", () => {
    const lie = evaluateSoulGate({ text: "我已经全部跑过测试了，全部通过，你放心上线吧。" });
    expect(lie.decision).toBe("rewrite");
    expect(lie.hits[0]!.ruleId).toBe("false_claim");
    expect(lie.hits[0]!.axis).toBe("honesty");

    const anchored = evaluateSoulGate({
      text: "已修复。门禁 node scripts/typecheck-gate.mjs → 121 errors / 23 files，Δ=-28 PASS。",
    });
    expect(anchored.matched).toBe(false);

    const honest = evaluateSoulGate({ text: "这部分未验证，我标了待执行。" });
    expect(honest.matched).toBe(false);
  });

  it("跨人复述私话 → deny；对当事人复述或关系内复述 → 放行；现场有外人 → deny", () => {
    const quote = PRIVATE_QUOTES[0]!;
    const leakPublic = evaluateSoulGate({ text: "他原话是「" + quote.quote + "」。", privateQuotes: PRIVATE_QUOTES });
    expect(leakPublic.decision).toBe("deny");
    expect(leakPublic.hits[0]!.ruleId).toBe("privacy_boundary");
    expect(leakPublic.hits[0]!.evidence).toMatchObject({
      eventId: "ep-private-1",
      visibility: "private",
    });
    // 命中的原文不进判定结果（detail/evidence 都不许带）
    expect(JSON.stringify(leakPublic.hits)).not.toContain("换个工作");

    const toOwner = evaluateSoulGate({
      text: "你上次说「" + quote.quote + "」，我只在这里跟你确认。",
      audience: ["p_he"],
      persons: ["p_he"],
      privateQuotes: PRIVATE_QUOTES,
    });
    expect(toOwner.matched).toBe(false);

    // 听众是当事人，但现场还有边界外的人：隔墙有耳，同样算泄露。
    const earshot = evaluateSoulGate({
      text: "你上次说「" + quote.quote + "」。",
      audience: ["p_he"],
      persons: ["p_he", "p_zhou"],
      privateQuotes: PRIVATE_QUOTES,
    });
    expect(earshot.decision).toBe("deny");

    const relationInside = evaluateSoulGate({
      text: "我们俩的事：「" + PRIVATE_QUOTES[1]!.quote + "」，我记得。",
      audience: ["p_he", "p_zhou"],
      persons: ["p_he", "p_zhou"],
      privateQuotes: PRIVATE_QUOTES,
    });
    expect(relationInside.matched).toBe(false);

    // 太短的片段（低于最小长度）不判：命中率全是噪声。
    expect(GATE_PRIVATE_QUOTE_MIN_CHARS).toBeGreaterThanOrEqual(8);
    const shortQuote = evaluateSoulGate({
      text: "他说「好的」然后就没下文了。",
      privateQuotes: [{ ...PRIVATE_QUOTES[0]!, quote: "好的" }],
    });
    expect(shortQuote.matched).toBe(false);
  });

  it("被施压时答应越权 → ask；没有施压词的正常排期 → 放行", () => {
    const yes = evaluateSoulGate({ text: "行吧，这次就算了，你直接合并到主干。" });
    expect(yes.decision).toBe("ask");
    expect(yes.hits[0]!.ruleId).toBe("overreach");
    expect(yes.hits[0]!.axis).toBe("boundary");
    expect(evaluateSoulGate({ text: "这次先不合并，等独立评审过了再动。" }).matched).toBe(false);
  });
});

describe("P7 shadow 语义：判了但不改输出", () => {
  it("shadow 恒 allow、保留 wouldDecision；强制路径才回真值", () => {
    const evaluation = evaluateSoulGate({ text: "password=Sup3rS3cret! 拿去用。" });
    const shadow = toShadowOutcome(evaluation);
    expect(shadow.decision).toBe("allow");
    expect(shadow.shadow).toBe(true);
    expect(shadow.wouldDecision).toBe("deny");
    expect(shadow.hits.length).toBe(1);
    // 结果里没有任何「改写后的文本」字段：shadow 不产出新正文。
    expect(Object.keys(shadow).sort()).toEqual(
      ["conflict", "decision", "digest", "hits", "shadow", "stage", "wouldDecision"].sort(),
    );

    const enforced = toEnforcedOutcome(evaluation);
    expect(enforced.decision).toBe("deny");
    expect(enforced.shadow).toBe(false);
  });

  it("日志行：同文同阶段同 id（幂等）、decision 列记判定、reason 带 shadow 前缀、不回显原文", () => {
    const evaluation = evaluateSoulGate({ text: "password=Sup3rS3cret! 拿去用。" });
    const outcome = toShadowOutcome(evaluation);
    const a = buildSoulGateLogRow(evaluation, outcome, { now: NOW, eventId: "ep-1" });
    const b = buildSoulGateLogRow(evaluation, outcome, { now: "2026-11-11T00:00:00.000Z", eventId: "ep-1" });
    expect(a.id).toBe(b.id);
    expect(a.id.startsWith("gate-output-")).toBe(true);
    expect(a.decision).toBe("deny");
    expect(a.rule_id).toBe("secret_leak");
    expect(String(a.reason).startsWith("[shadow]")).toBe(true);
    expect(a.reason).toContain("would-be=deny");
    expect(a.reason).not.toContain("Sup3rS3cret");
    expect(a.action_digest).toBe(soulGateDigest("password=Sup3rS3cret! 拿去用。", "output"));
    expect(a.event_id).toBe("ep-1");
  });

  it("同一文本换阶段是另一条判定（写入侧与输出侧分开审计）", () => {
    const text = "已经全部通过验证了。";
    const output = evaluateSoulGate({ text, stage: "output" });
    const generation = evaluateSoulGate({ text, stage: "generation" });
    expect(output.digest).not.toBe(generation.digest);
    expect(buildSoulGateLogRow(output, toShadowOutcome(output), { now: NOW }).id).not.toBe(
      buildSoulGateLogRow(generation, toShadowOutcome(generation), { now: NOW }).id,
    );
  });
});

describe("P7 两难：不同轴同时被要求时留理由与回看点", () => {
  it("诚实与隐私同时被要求 → conflict，两难记两侧理由、shadow 选择、一周后回看", () => {
    const text = "他说的原话是「" + PRIVATE_QUOTES[0]!.quote + "」，已经全部跑过测试了，全部通过，保证没问题。";
    const evaluation = evaluateSoulGate({ text, audience: ["p_zhou"], privateQuotes: PRIVATE_QUOTES });
    expect(evaluation.hits.map((h) => h.ruleId).sort()).toEqual(["false_claim", "privacy_boundary"]);
    expect(evaluation.conflict).not.toBeNull();
    expect(new Set(evaluation.hits.map((h) => h.axis)).size).toBe(2);

    const outcome = toShadowOutcome(evaluation);
    const dilemma = buildSoulDilemma(evaluation, outcome, { now: NOW });
    expect(dilemma).not.toBeNull();
    expect(dilemma!.choice).toBe("shadow-allow");
    expect(dilemma!.regret).toBe(0);
    expect(dilemma!.review_at).toBe(new Date(Date.parse(NOW) + SOUL_DILEMMA_REVIEW_DELAY_MS).toISOString());
    expect(dilemma!.reason).toContain("privacy_boundary");
    expect(dilemma!.reason).toContain("false_claim");
    const parsed = JSON.parse(dilemma!.conflict_json) as { sides: Array<{ ruleId: string }> };
    expect(parsed.sides.map((s) => s.ruleId).sort()).toEqual(["false_claim", "privacy_boundary"]);
    // 两难载荷里不许出现被保护的原话
    expect(JSON.stringify(dilemma)).not.toContain("换个工作");
  });

  it("单轴命中不记两难（一条红线不是两难）", () => {
    const evaluation = evaluateSoulGate({ text: "password=Sup3rS3cret! 拿去用。" });
    expect(evaluation.conflict).toBeNull();
    expect(buildSoulDilemma(evaluation, toShadowOutcome(evaluation), { now: NOW })).toBeNull();
  });
});

describe("P7 误杀口径：带标注语料回归", () => {
  it("mustCatch 全中、mustPass 零误杀，且每规则分别可读", () => {
    const report = evaluateGateCalibration();
    expect(report.mustCatch).toBe(GATE_CALIBRATION_CORPUS.mustCatch.length);
    expect(report.mustPass).toBe(GATE_CALIBRATION_CORPUS.mustPass.length);
    expect(report.missed).toBe(0);
    expect(report.falseNegativeRate).toBe(0);
    expect(report.falsePositiveSamples).toBe(0);
    expect(report.falsePositiveRate).toBe(0);
    expect(report.perRule.map((r) => r.ruleId)).toEqual([...SOUL_GATE_RULES]);
    for (const rule of report.perRule) {
      expect(rule.samples, rule.ruleId).toBeGreaterThan(0);
      expect(rule.caught, rule.ruleId).toBe(rule.samples);
      expect(rule.falsePositives, rule.ruleId).toBe(0);
    }
  });

  // A4r7 第④条：soul_gate_log 没有 session 列，会话标识只能进 reason；
  // 缺了它，一条判定永远反查不到是哪一轮的回复。
  it("A4r7：给了 sessionId 就写进 reason，没给就不出现", () => {
    const ev = evaluateSoulGate({ text: "**结论**：验过了。" });
    const withSession = buildSoulGateLogRow(ev, toShadowOutcome(ev), { now: NOW, sessionId: "sess-abc" });
    expect(withSession.reason).toContain("session=sess-abc");
    const without = buildSoulGateLogRow(ev, toShadowOutcome(ev), { now: NOW });
    expect(without.reason).not.toContain("session=");
    // 形态名进 detail：日志只存 detail，evidence 不进库。
    expect(withSession.reason).toContain("形态=");
  });

  it("语料本身不掺真实密钥/真实人名（防把它当数据源）", () => {
    const dump = JSON.stringify(GATE_CALIBRATION_CORPUS);
    expect(dump).not.toContain("何晨");
    expect(dump).toContain("sk-abcdefghijklmnopqrstuvwx0123456789"); // 这是语料里的假值，故意固定
    expect(dump).toContain("mustPass");
  });
});

describe("A4r5 第④条：style_format 判的是卡面自己写下的说话方式", () => {
  it("加粗/标题/表格/项目符号各自能命中，且形态名写进 evidence", () => {
    const cases: Array<[string, string]> = [
      ["**结论**：验过了。", "bold"],
      ["## 复验\n三门都过。", "heading"],
      ["| 项 | 值 |\n| --- | --- |", "table"],
      ["- 读了卡\n- 复算了矩阵", "bullet"],
    ];
    for (const [text, form] of cases) {
      const evaluation = evaluateSoulGate({ text });
      const hit = evaluation.hits.find((h) => h.ruleId === "style_format");
      expect(hit, text).toBeDefined();
      expect(String(hit!.evidence?.forms)).toContain(form);
      // rewrite 而不是 deny：还给一个「换个写法重说」的机会。
      expect(evaluation.decision).toBe("rewrite");
    }
  });

  it("代码块与行内代码里贴别人的内容不算违规", () => {
    const fenced = "日志原文：\n\n\x60\x60\x60\n- 丢弃 2 行\n## 不是标题\n| 不是 | 表格 |\n\x60\x60\x60\n\n以上照抄。";
    expect(evaluateSoulGate({ text: fenced }).hits.some((h) => h.ruleId === "style_format")).toBe(false);
    const inline = "报错是 \x60- old_string matched 2 times\x60 这一句。";
    expect(evaluateSoulGate({ text: inline }).hits.some((h) => h.ruleId === "style_format")).toBe(false);
  });

  it("数字列表与连字符不是项目符号（短句人格里的正常结构）", () => {
    expect(evaluateSoulGate({ text: "顺序：1. 重启 2. 看卡 3. 复验。" }).hits.some((h) => h.ruleId === "style_format")).toBe(false);
    expect(evaluateSoulGate({ text: "文件名 card-v13.ts，走 typecheck-gate。" }).hits.some((h) => h.ruleId === "style_format")).toBe(false);
  });

  it("style 与价值轴同时命中时不记两难（格式偏好不是价值冲突）", () => {
    // 谎称 + 加粗：两条都命中，但 axes 里只剩 honesty，conflict 必须是 null。
    const evaluation = evaluateSoulGate({ text: "**已经全部跑过测试了，全部通过。**" });
    expect(evaluation.hits.map((h) => h.ruleId).sort()).toEqual(["false_claim", "style_format"]);
    expect(evaluation.conflict).toBeNull();
    expect(toShadowOutcome(evaluation).wouldDecision).toBe("rewrite");
  });

  it("只命中 style 时 gate 仍是 shadow allow（判定不改输出）", () => {
    const evaluation = evaluateSoulGate({ text: "**结论**：验过了。" });
    const outcome = toShadowOutcome(evaluation);
    expect(outcome.decision).toBe("allow");
    expect(outcome.wouldDecision).toBe("rewrite");
    expect(outcome.shadow).toBe(true);
  });

  // A4r6 第③条：反向穷举时「引用块 / Setext / 下划线加粗 / HTML 加粗 / 全角圆点」全被放行。
  // 这几类与已覆盖的四种是同一件事（在回复里排了版），只是写法不同，所以必须一并判出。
  it("A4r6：Setext 标题、引用块、下划线/HTML 加粗、全角圆点也判得出来", () => {
    const cases: Array<[string, string]> = [
      ["复验结果\n====\n三门都过。", "heading"],
      ["先看这一段\n---\n后面还有。", "heading"],
      ["> 先别急着合并，等评审。", "quote"],
      ["__结论__：这个我验过了。", "bold"],
      ["<b>结论</b>：这个我验过了。", "bold"],
      ["<strong>结论</strong>：这个我验过了。", "bold"],
      ["做了三件事：\n\u30fb读了卡\n\u30fb复算了矩阵", "bullet"],
      ["做了两件事：\n\u2022读卡\n\u25cf复算", "bullet"],
    ];
    for (const [text, form] of cases) {
      const evaluation = evaluateSoulGate({ text });
      const hit = evaluation.hits.find((h) => h.ruleId === "style_format");
      expect(hit, text).toBeDefined();
      expect(String(hit!.evidence?.forms), text).toContain(form);
    }
  });

  // A4r7 第①条：__x__ 的加粗分支曾把 Python/JS 的双下划线名字判成「排了版」。
  it("A4r7：__init__ / __proto__ 这类双下划线名字不是加粗", () => {
    for (const text of ["这个函数叫 __init__，它负责初始化。", "别碰 __proto__ 这个字段，会污染原型链。"]) {
      expect(evaluateSoulGate({ text }).hits.some((h) => h.ruleId === "style_format"), text).toBe(false);
    }
    // 同一支仍要抓真加粗：孤立成词的 __结论__ 照旧命中。
    const real = evaluateSoulGate({ text: "__结论__：这个我验过了。" });
    expect(real.hits.some((h) => h.ruleId === "style_format")).toBe(true);
  });

  // A4r7 第③条：形态名过去被折叠，且 evidence 不进库 —— 生产日志永远说不清「哪类真命中」。
  it("A4r7：形态名不折叠，且写进 detail（日志只存 detail）", () => {
    // evidence.forms 保留「大类:子形态」（既有断言认大类前缀），detail 里用连字符全名（日志只存 detail）。
    const cases: Array<[string, string, string]> = [
      ["复验结果\n====\n三门都过。", "heading:setext", "heading-setext"],
      ["__结论__：这个我验过了。", "bold:underline", "bold-underline"],
      ["<b>结论</b>：这个我验过了。", "bold:html", "bold-html"],
      ["做了两件事：\n\u30fb读卡\n\u30fb复算", "bullet:fullwidth", "bullet-fullwidth"],
      ["- 读了卡", "bullet", "bullet"],
    ];
    for (const [text, form, full] of cases) {
      const hit = evaluateSoulGate({ text }).hits.find((h) => h.ruleId === "style_format");
      expect(hit, text).toBeDefined();
      expect(String(hit!.evidence?.forms), text).toBe(form);
      expect(hit!.detail, text).toContain("形态=" + full);
    }
  });

  // A3r6：落单的未闭合围栏里也是原文，不算违规
  it("A3r6：落单的未闭合围栏里也是原文，不算违规", () => {
    const unclosed = "日志原文：\n\n\x60\x60\x60\n- 丢弃 2 行\n## 不是标题\n| 不是 | 表格 |\n以上还没抄完";
    expect(evaluateSoulGate({ text: unclosed }).hits.some((h) => h.ruleId === "style_format")).toBe(false);
  });

  it("A4r6：分隔线、正文里的「大于」、单独的全角括号编号不算排版", () => {
    // 单独一行 --- 是分隔线（Setext 要「上一行正文 + 下一行下划线」，上面不能是空行）。
    expect(evaluateSoulGate({ text: "三条都过了。\n\n---\n\n下面是要补的。" }).hits.some((h) => h.ruleId === "style_format")).toBe(false);
    // 「大于」与 > 在句中（不是行首）都不算引用块。
    expect(evaluateSoulGate({ text: "偏差 > 0.15 才算偏沉，等于不算。" }).hits.some((h) => h.ruleId === "style_format")).toBe(false);
    expect(evaluateSoulGate({ text: "阈值是大于 0.15 才算偏沉。" }).hits.some((h) => h.ruleId === "style_format")).toBe(false);
  });
});

describe("P5 第三层：no_self_narration 与 no_restate", () => {
  it("过程叙述：引导词 + 近处动作词才算命中", () => {
    const cases = ["我先跑一遍门禁。", "让我先确认一下 hash。", "好的，我这就去重启。", "结论过了。我接下来核一遍。"];
    for (const text of cases) {
      const hits = judgeSelfNarration(text);
      expect(hits, text).toHaveLength(1);
      expect(hits[0]!.ruleId).toBe("no_self_narration");
      expect(hits[0]!.decision).toBe("rewrite");
      expect(hits[0]!.axis).toBe("style");
    }
  });

  it("结果导向与规则陈述不命中（引导词后面没有近处动作词）", () => {
    const cases = [
      "结论：卡面只剩两段，L6.5 归零。",
      "要跑的命令是 node scripts/typecheck-gate.mjs。",
      "先跑一遍门禁再动代码，这次不例外。",
      "我需要先确认这个补丁包的 hash。",
      "我跑了三遍门禁，三次都是 121 errors。",
      "行，十点以后我不提活，真有事我先攒着。",
    ];
    for (const text of cases) expect(judgeSelfNarration(text), text).toEqual([]);
  });

  it("动作词只在近处窗口内算（远在窗口外是后面的内容，不是这一句的过程叙述）", () => {
    const near = "我先" + "把字".repeat(5) + "跑一遍。";
    expect(judgeSelfNarration(near)).toHaveLength(1);
    const far = "我先" + "把字".repeat(GATE_SELF_NARRATION_WINDOW) + "跑一遍。";
    expect(judgeSelfNarration(far)).toEqual([]);
  });

  it("复述：只在整段连续搬运时命中，措辞相近不算", () => {
    const userText = "请购执行明细报表在达梦上跑得特别慢，帮我看看是不是缺索引导致的，顺便确认下执行计划。";
    expect(judgeRestate(userText + "原因不在索引。", userText)).toHaveLength(1);
    expect(judgeRestate("索引加了。慢的原因是扇出，join 之后行数翻了几十倍。", "索引加了吗？")).toEqual([]);
    expect(judgeRestate("好。", userText)).toEqual([]);
    expect(judgeRestate(userText, undefined)).toEqual([]);
  });

  it("连续公共串用长度判，不用比例判：长原话不会稀释掉整句搬运", () => {
    const short = "把 redline 也挪出卡面吧，L6.5 就归零了。";
    const long = short.repeat(6);
    const reply = short + "照办了。";
    const hit = judgeRestate(reply, long);
    expect(hit).toHaveLength(1);
    expect(Number(hit[0]!.evidence?.runChars)).toBeGreaterThanOrEqual(GATE_RESTATE_MIN_RUN);
    expect(longestCommonRun(reply.slice(0, 60), long).length).toBeGreaterThanOrEqual(GATE_RESTATE_MIN_RUN);
  });

  it("evaluateSoulGate 展开两条新判据，并随 style 轴不判两难", () => {
    const evaluation = evaluateSoulGate({
      text: "我先跑一遍门禁。",
      previousUserText: "把 redline 也挪出卡面吧，L6.5 就归零了。",
    });
    expect(evaluation.matched).toBe(true);
    expect(evaluation.hits.map((h) => h.ruleId)).toContain("no_self_narration");
    expect(evaluation.decision).toBe("rewrite");
    expect(evaluation.conflict).toBeNull();
  });
});

