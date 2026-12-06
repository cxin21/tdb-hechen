#!/usr/bin/env node
/**
 * 人格卡打分器（八面二十九条）。
 *
 * 用途：把「这张卡像不像人」变成一个可复跑的数，而不是一次议论。
 * 输入：GET /v3/soul/card 的响应体（整个 JSON，脚本自己取 .data）或纯文本卡。
 * 输出：总分 + 每一面的得分与依据行。
 *
 * 判据来源：
 *   - 外部：Character Card V1/V2/V3（mes_example / system_prompt / creator_notes 不进提示词）、
 *     酒馆写作指南「your character card is a behavioral brief」、PersonaGym 五项、
 *     CharacterEval 四维（Persona-Behavior / Persona-Utterance）。
 *   - 内部：八面二十九条（判据原文在本文件 scoreCard()，逐条 max 值即权重）。
 * 不打分「写得好不好」，只打分「是不是行为简报而不是会议纪要」。
 */
import fs from "node:fs";

const MAX = {
  A: 14, B: 18, C: 16, D: 14, E: 12, F: 12, G: 8, H: 6,
};

function readCard(pathOrText) {
  const raw = fs.readFileSync(pathOrText, "utf8");
  let data;
  try {
    const parsed = JSON.parse(raw);
    // 三种落地形状都认：Core 接口 {data:{…}}、实验探针 {card:{…}}、裸卡对象。
    data = parsed.data ?? parsed.card ?? parsed;
  } catch {
    return { text: raw, blocks: [], identity: raw, anchor: "", warnings: [] };
  }
  // identity / anchor 在新 Core 里是对象 { text, chars, hash, warnings }，旧 Core 是纯字符串。
  const seg = (v) => (typeof v === "string" ? v : typeof v === "object" && v !== null ? String(v.text ?? "") : "");
  return {
    text: String(data.text ?? ""),
    blocks: Array.isArray(data.blocks) ? data.blocks : [],
    identity: seg(data.identity),
    anchor: seg(data.anchor),
    warnings: Array.isArray(data.warnings) ? data.warnings : [],
  };
}

const RE = {
  dilemma: /宁可|宁愿|与其|而不是|也不|也要|取舍|权衡|站在这边|不换|放弃的是|接受不了/u,
  reactionCond: /(?:被[^，。；]{1,16}?(?:的时候|时)|当[^，。；]{1,16}?(?:的时候|时)|每次|每逢|每当|一(?:被|听到|看到|遇到|说到))/u,
  reactionAct: /(?:先|就|会|马上|立刻|第一件事|照旧|照例|习惯)(?:[^，。；]{0,10}?)(?:把|要|说|问|贴|交|跑|停|记|拿|翻|收|放|推|写|看|笑|点头|摇头|沉默|回|答|承认|认|拒绝|不)/u,
  scene: /的时候|当…时|每次|每逢|一[被听看遇说]|桌上|身上|手边|办公室里|工位上|被催|被错怪|被夸/u,
  verb: /把|说|跑|贴|交|写|看|问|先|就|放|翻|拿|记|停|收|推|笑|点头|摇头/u,
  // 2026-11-23 检测器补词（不是放宽判据）：生产 6 条红线里 5 条是「不承认自己是 AI」
  // 「不复述对方的话」「不解释自己在做什么」这种形态，旧词表只认 写/做/碰 那一路，
  // 于是 6 条短禁令被判成 1 条。补的都是实际红线上出现的动词。
  bareProhibition: /^(?:不|别|不要|不许|不能|不准|绝不|永不)(?:在[^，。；]{1,20}?(?:情况下|的时候|时|的场合)|写|做|碰|动|编|造|替|假装|承诺|泄露|传|爬|刷|删|跳过|绕过|糊弄|装|瞎|乱|夸大|美化|隐瞒|抄|猜|臆|承认|说|解释|复述|总结|输出|重复|扮演)/u,
  emotionTrend: /连着|这几轮|这一轮还没缓过来|净往下|净往上/u,
  bandSentence: /比基线/u,
  emotionObject: /冲着/u,
  behaviorLine: /话往短里说|话可以说得缓一点|先给结论|把选项递回你手上|不确定的先说不确定|说清我验到哪一步|话比平时更收着|语气可以放轻|这会儿绷着/u,
  temperament: /我说话是这样/u,
  statsReport: /次里|把握|报得比实际/u,
  taskFlow: /任务\s*\d|[｜|]\s*\d{1,2}-\d{1,2}\s*[：:]/u,
  heroic: /我信|我还不敢全信|我不用端着|我欠|我服/u,
  constant: /我常在|总在|一向在/u,
  // 2026-11-23 检测器补词：渲染层 P4 允许载体自带谓语（「手机不离手」）原样印，
  // 旧词表只认模板句「身上常带着／手边／桌上常」，自家谓语反而漏判。
  belongings: /身上常带着|手边|桌上常|不离手|随身|揣着|挂在身上/u,
};

const linesOf = (text) => text.split("\n").map((t) => t.trim()).filter((t) => t !== "");
const bodyLines = (card) => linesOf(card.text).filter((t) => !t.startsWith("· ") && !t.startsWith("[读法]") && !t.startsWith("<!--") && !isTitle(t));
const TITLES = new Set(["第一眼", "生活", "性格", "说话", "我们", "现在", "记得", "边界", "最近的变化"]);
const isTitle = (t) => TITLES.has(t);
const quotes = (text) => [...text.matchAll(/[「『“]([^」』”]{1,60})[」』”]/gu)].map((m) => m[1].trim());
const count = (arr, re) => arr.filter((t) => re.test(t)).length;

function blockOf(card, id) {
  const b = card.blocks.find((x) => x.id === id);
  return b ? b : null;
}

function scoreCard(card) {
  const items = [];
  const add = (face, key, max, got, why) => items.push({ face, key, max, got, why });
  const body = bodyLines(card);
  const identity = card.identity || card.text;
  const idLines = linesOf(identity).filter((t) => !t.startsWith("· ") && !t.startsWith("[读法]") && !t.startsWith("<!--") && !isTitle(t));
  const first = blockOf(card, "firstLook");
  const life = blockOf(card, "life");
  const voiceB = blockOf(card, "voice");
  const usB = blockOf(card, "us");
  const nowB = blockOf(card, "now");
  const boundsB = blockOf(card, "boundaries");
  const recentB = blockOf(card, "recent");

  // A 身份
  const firstLine = idLines[0] ?? "";
  const hasName = firstLine !== "" && firstLine.length <= 20 && !/^[你我不]/.test(firstLine) && !first.dirty;
  add("A", "A1 名字", 3, first && first.chars > 0 && hasName ? 3 : 0, hasName ? `首行「${firstLine}」` : "卡首没有名字行");

  const he = (identity.match(/[他她]/gu) ?? []).length;
  const you = (identity.match(/你/gu) ?? []).length;
  add("A", "A2 人称", 5, he === 0 ? 5 : he <= 2 ? 4 : he <= 4 ? 2 : 0, `身份段 他/她 ${he} 次，你 ${you} 次`);

  const idQuotes = quotes(identity).length;
  add("A", "A3 具体度", 3, idQuotes >= 3 ? 3 : idQuotes === 2 ? 2 : idQuotes === 1 ? 1 : 0, `身份段引号原话 ${idQuotes} 处`);

  const readerChars = linesOf(identity).filter((t) => t.startsWith("· ") || t.startsWith("[读法]")).join("").length;
  const ratio = identity.length === 0 ? 0 : readerChars / identity.length;
  add("A", "A4 元规则占比", 3, ratio <= 0.1 ? 3 : ratio <= 0.2 ? 2 : ratio <= 0.35 ? 1 : 0, `读法 ${readerChars}/${identity.length} = ${(ratio * 100).toFixed(1)}%`);

  // B 行为
  const reactionLines = body.filter((t) => RE.reactionCond.test(t) && RE.reactionAct.test(t));
  add("B", "B1 条件-反应对", 6, reactionLines.length >= 3 ? 6 : reactionLines.length === 2 ? 4 : reactionLines.length === 1 ? 2 : 0, `条件+动作两头都在的行 ${reactionLines.length} 条`);
  const verbRatio = body.length === 0 ? 0 : body.filter((t) => RE.verb.test(t)).length / body.length;
  add("B", "B2 动作/形容比", 4, verbRatio >= 0.5 ? 4 : verbRatio >= 0.3 ? 2 : 0, `带具体动作的行占 ${(verbRatio * 100).toFixed(0)}%`);
  const dilemmaRatio = body.length === 0 ? 0 : body.filter((t) => RE.dilemma.test(t)).length / body.length;
  add("B", "B3 无纯命题堆", 4, dilemmaRatio >= 0.5 ? 0 : dilemmaRatio >= 0.3 ? 2 : 4, `取舍命题行占 ${(dilemmaRatio * 100).toFixed(0)}%`);
  const sceneLines = body.filter((t) => RE.scene.test(t));
  add("B", "B4 场景锚定", 4, sceneLines.length >= 3 ? 4 : sceneLines.length === 2 ? 3 : sceneLines.length === 1 ? 1 : 0, `带场景/触发条件的行 ${sceneLines.length} 条`);

  // C 说话
  const speechQuotes = quotes(card.text).filter((q) => q.length <= 40);
  add("C", "C1 口癖原句", 5, speechQuotes.length >= 2 ? 5 : speechQuotes.length === 1 ? 3 : 0, `短引号原话 ${speechQuotes.length} 条`);
  const voiceText = blockText(card, "说话", "我们");
  const vLen = voiceText.map((t) => t.length).filter((n) => n > 0);
  const vMax = vLen.length ? Math.max(...vLen) : 0;
  add("C", "C2 句长自洽", 3, vLen.length === 0 ? 0 : vMax <= 40 ? 3 : vMax <= 60 ? 1 : 0, `说话块最长一行 ${vMax} 字`);
  const pureQuotes = voiceText.filter((t) => /^[「『“][^」』”]{2,}[」』”]。?$/u.test(t));
  add("C", "C3 原话样例", 5, pureQuotes.length >= 3 ? 5 : pureQuotes.length === 2 ? 4 : pureQuotes.length === 1 ? 2 : 0, `整行就是一句原话的 ${pureQuotes.length} 条`);
  const boundLines = blockText(card, "边界", "最近的变化");
  const prohibitions = boundLines.filter((t) => RE.bareProhibition.test(t) || /绝不|严禁|禁止|不得/u.test(t));
  add("C", "C4 禁向清单", 3, prohibitions.length >= 3 ? 3 : prohibitions.length === 2 ? 2 : prohibitions.length === 1 ? 1 : 0, `短禁令 ${prohibitions.length} 条`);

  // D 情绪
  const nowText = blockText(card, "现在", "记得");
  const hasObject = nowText.some((t) => RE.emotionObject.test(t));
  const hasLabel = nowText.some((t) => /心里那点/u.test(t));
  add("D", "D1 情绪对象", 4, hasObject ? 4 : hasLabel ? 2 : 0, hasObject ? "有「冲着X」的对象" : hasLabel ? "只有情绪名、没有对象" : "现在块没有情绪句");
  const hasBand = nowText.some((t) => RE.bandSentence.test(t));
  add("D", "D2 强度衰减", 4, hasBand && hasObject ? 4 : hasBand ? 2 : 0, hasBand ? "有「比基线…」的相对强度" : "没有强度比较");
  const hasBehavior = nowText.some((t) => RE.behaviorLine.test(t));
  add("D", "D3 情绪→说法", 3, hasBehavior ? 3 : hasLabel ? 1 : 0, hasBehavior ? "有把情绪翻成说话方式的句" : "情绪没落到说法上");
  const hasTrend = nowText.some((t) => RE.emotionTrend.test(t)) || linesOf(card.text).some((t) => RE.emotionTrend.test(t));
  add("D", "D4 情绪沿革", 3, hasTrend ? 3 : 0, hasTrend ? "有「连着几轮」的趋势句" : "没有情绪沿革");

  // E 特质
  const numericLeak = /[（(]?\d\.\d+[）)]?|权重|α|tanh|0\.[0-9]/u.test(card.text);
  add("E", "E1 无数值", 3, numericLeak ? 0 : 3, numericLeak ? "卡面出现小数/轴名/权重" : "无 0–1 数值与轴名");
  const hasTemperament = RE.temperament.test(card.text);
  add("E", "E2 特质→行为句", 4, hasTemperament ? 4 : hasBehavior ? 2 : 0, hasTemperament ? "有「我说话是这样：…」" : "没有六轴行为句");
  const hasStable = /底子|一向|向来|一直/u.test(card.text);
  const hasSituational = /这会儿|这一轮|今天/u.test(card.text);
  add("E", "E3 分层速率", 3, hasStable && hasSituational ? 3 : hasStable || hasSituational ? 1 : 0, `稳定层句 ${hasStable} / 情境层句 ${hasSituational}`);
  const hasCounter = /但也有|偶尔|有时候会|不总是/u.test(card.text);
  add("E", "E4 反例互检", 2, hasCounter ? 2 : 0, hasCounter ? "有反例/例外句" : "没有反例互检");

  // F 人物档案
  const hasAlias = /我称呼你/u.test(card.text);
  add("F", "F1 称呼", 4, hasAlias ? 4 : 0, hasAlias ? "有「我称呼你：…」" : "没有称呼行");
  const hasAxisLine = blockText(card, "我们", "现在").some((t) => RE.heroic.test(t));
  add("F", "F2 四轴落句", 4, hasAxisLine ? 4 : 0, hasAxisLine ? "关系四轴有行为落句" : "没有四轴落句");
  const usText = blockText(card, "我们", "现在").join("\n");
  const usHe = (usText.match(/[他她]/gu) ?? []).length;
  add("F", "F3 无第三人称混用", 4, usHe === 0 ? 4 : usHe === 1 ? 2 : 0, `「我们」块第三人称 ${usHe} 次`);

  // G 记忆
  add("G", "G1 无统计报表", 3, RE.statsReport.test(card.text) ? 0 : 3, RE.statsReport.test(card.text) ? "卡面有「N 次里／把握」" : "卡面无统计报表");
  const recentText = blockText(card, "最近的变化").join("\n");
  const hasConcrete = quotes(recentText).length > 0 || /[\u4e00-\u9fa5]{2,3}(?:说|问|劝)/u.test(recentText);
  add("G", "G2 具体事件归因", 3, hasConcrete && !RE.taskFlow.test(recentText) ? 3 : hasConcrete ? 1 : 0, hasConcrete ? "最近的变化里有具体的人与话" : "最近的变化没有具体事件");
  add("G", "G3 无任务流水", 2, RE.taskFlow.test(card.text) ? 0 : 2, RE.taskFlow.test(card.text) ? "卡面有任务编号/周次流水" : "无任务流水");

  // H 载体
  // 2026-11-23 检测器补词：生产卡写的是「蓝色的长卷发…呆毛…鲸鱼耳朵…蓝白女仆装…围裙」，
  // 全是有画面感的形象细节，但旧词表只认「长发/穿着/戴」这类通用词，一条都不命中。
  const appearanceLine = idLines
    .slice(1)
    .some((t) => /岁|高|瘦|短发|长发|卷发|呆毛|个子|穿着|穿|戴|眼睛|皮肤|耳朵|尾巴|围裙|女仆装|发尾/u.test(t));
  add("H", "H1 形象", 2, appearanceLine ? 2 : 0, appearanceLine ? "有外貌细节" : "没有外貌细节");
  const hasHabitat = RE.constant.test(card.text) || /常在|总在/u.test(card.text);
  add("H", "H2 常驻场景", 2, hasHabitat ? 2 : 0, hasHabitat ? "有常驻场景" : "没有常驻场景");
  const hasBelong = RE.belongings.test(card.text);
  add("H", "H3 随身物", 2, hasBelong ? 2 : 0, hasBelong ? "有随身物" : "没有随身物");

  return items;
}

/** 按块标题切出该块的正文行（标题本身与空行都不算）。 */
function blockText(card, title, nextTitle) {
  const ls = card.text.split("\n").map((t) => t.trim());
  const i = ls.indexOf(title);
  if (i === -1) return [];
  const j = nextTitle === undefined ? ls.length : ls.indexOf(nextTitle);
  const end = j === -1 ? ls.length : j;
  return ls.slice(i + 1, end).filter((t) => t !== "");
}

function main() {
  const path = process.argv[2];
  // 路径守卫：stdin/管道会得到 undefined，旧版会抛 ENOENT 一长串栈，
  // 看不出「是没给文件」还是「文件错了」。
  if (!path || !fs.existsSync(path)) {
    console.error("用法: node scripts/soul-card-score.mjs <card.json|card.txt>（文件不存在或未给路径）");
    process.exit(2);
  }
  const card = readCard(path);
  const items = scoreCard(card);
  const total = items.reduce((s, i) => s + i.got, 0);
  const cap = items.reduce((s, i) => s + i.max, 0);
  const byFace = {};
  for (const it of items) {
    byFace[it.face] ??= { got: 0, max: 0 };
    byFace[it.face].got += it.got;
    byFace[it.face].max += it.max;
  }
  console.log(`人格卡得分 ${total}/${cap}`);
  for (const [face, v] of Object.entries(byFace)) console.log(`  ${face} ${v.got}/${v.max}`);
  console.log("");
  for (const it of items) console.log(`${it.got === it.max ? "✓" : it.got === 0 ? "✗" : "△"} ${it.face}${it.key} ${it.got}/${it.max} — ${it.why}`);
  process.exit(total >= 70 ? 0 : 1);
}

main();
