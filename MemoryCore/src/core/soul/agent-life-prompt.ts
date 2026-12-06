/**
 * P2 她自己的生活：从事件里提炼「她喜欢什么 / 受不了什么 / 平常在干什么」的提示词。
 *
 * 三条取舍写在这里，免得日后重推：
 *
 * 1) 只认**她自己的原话**。素材同时给了用户的话与她的话，但只有她的话能当依据——
 *    「你说你想吃白米饭」不是她的口味，「我说那我投白米饭」才是。这两句在文本里长得很像，
 *    所以提示词里先把两者的边界钉死，而不是靠解析器事后分辨。
 *
 * 2) 抽不出就不抽。宁可这一轮 0 条，不可把「她在配合你」写成「她喜欢这个」——
 *    一条编出来的口味会一直挂在卡上，比空着伤得多。
 *
 * 3) 一栏一条、短句。卡面只印一行（我最喜欢X / 我受不了Y / 我平常Z），
 *    长句会被块上限截断，截断后的半句比不写更糟。
 */

import type { SoulEpisode } from "./types.js";

/** 四栏的说明写进提示词：模型要知道「routine」不是「今天干了什么」，也要知道 doings 不是 routine。 */
export const AGENT_LIFE_SYSTEM_PROMPT = [
  "你在给一个人物整理她自己的生活事实。",
  "只从「她自己说过的话」里抽，抽不出就返回空数组。",
  "输出严格 JSON，不要解释、不要 Markdown 代码块。",
].join("\n");

export interface AgentLifePromptEpisode {
  episodeId: string;
  kind: string;
  at: string;
  /** 用户说的话（不能当她自己的偏好依据）。 */
  userSaid: string;
  /** 她自己说的话（唯一可用依据）。 */
  agentSaid: string;
}

const MAX_EPISODES_IN_PROMPT = 20;
const MAX_SAID_CHARS = 160;

function clip(text: string, max: number): string {
  const body = String(text ?? "").trim().replace(/\s+/gu, " ");
  return body.length <= max ? body : body.slice(0, Math.max(0, max - 1)) + "…";
}

/** 一条 episode 里她说过的话：优先全文列，回落到首句与结果句（与 episodeRepaired 同口径）。 */
export function agentSaidOf(ep: SoulEpisode): string {
  const full = (ep.agentStanceFull ?? "").trim();
  if (full !== "") return clip(full, MAX_SAID_CHARS);
  const stance = (ep.agentStance ?? "").trim();
  if (stance !== "") return clip(stance, MAX_SAID_CHARS);
  return clip(ep.outcomeFull ?? ep.outcome ?? "", MAX_SAID_CHARS);
}

function userSaidOf(ep: SoulEpisode): string {
  return clip(ep.userStance ?? ep.title ?? "", MAX_SAID_CHARS);
}

export function buildAgentLifePrompt(episodes: readonly SoulEpisode[], now: string): string {
  const picked: AgentLifePromptEpisode[] = episodes.slice(0, MAX_EPISODES_IN_PROMPT).map((ep) => ({
    episodeId: ep.episodeId,
    kind: ep.kind,
    at: ep.at,
    userSaid: userSaidOf(ep),
    agentSaid: agentSaidOf(ep),
  }));
  return [
    `现在是 ${now}。下面是最近一批对话事件，每条给「他说的」与「她说的」。`,
    "",
    "请判断：从**她说的那些话**里，能不能看出她自己的生活事实？分四栏：",
    "- likes：她明确喜欢的东西（食物、做法、天气、动物、玩法…）。例：「白米饭配个热汤就很治愈」→ 我喜欢白米饭配热汤。",
    "- dislikes：她明确受不了/嫌弃的东西。没有依据就不要填。",
    "- routine：她平常在干什么（不是今天干了什么）。只有她说出「我一般/我平时/我常常」这类习惯时才填。",
    "- doings：她这两天正在做的事、手上正忙着的事（有起止的一段日子，不是习惯）。例：「这两天在弄那个报表的补丁」「刚把猫喂完」→ 在弄报表补丁。只有她说出「我在/我这两天/最近在弄」这类当下动作时才填；「我一般/我平时」属 routine，不要放这一栏。",
    "",
    "硬性要求：",
    "1. 依据只能来自「她说的」。「他说的」里的偏好不是她的偏好，不许当作依据。",
    "2. 每条必须给 evidence：从她说的那句话里**逐字**截取一小段（8–30 字），能在这段文本里原样找到。",
    "3. statement 写成她自己的口吻、去掉主语（例：「白米饭，没有之一」），不超过 40 字。",
    "4. 抽不出就输出 {\"items\":[]}。宁可空，不可编。",
    "",
    "输出 JSON：",
    '{"items":[{"field":"likes|dislikes|routine|doings","statement":"…","evidence":"逐字片段","episodeId":"…"}]}',
    "",
    "事件：",
    ...picked.map(
      (p, i) =>
        `${i + 1}. [${p.episodeId}] (${p.kind} / ${p.at})\n   他说的：${p.userSaid === "" ? "（空）" : p.userSaid}\n   她说的：${p.agentSaid === "" ? "（空）" : p.agentSaid}`,
    ),
  ].join("\n");
}
