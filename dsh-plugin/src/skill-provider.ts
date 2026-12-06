/**
 * Skill-catalog provider: the plugin's dynamic discovery half.
 *
 * 背景（用户裁决 2026-11-26）：系统提示词里那段【工具注入】（六行通道说明 +
 * <available_skills> 清单 + <knowledge_tools> 清单）不再由插件拼字符串塞进
 * 提示词。改为注册一个宿主 skill provider，让**宿主自己的** <available_skills>
 * 目录承载「这个 agent 现在看得见哪些技能 / 哪些知识资源」。理由：
 *
 *   1. 目录是宿主的持久 user 消息（kind: 'skill-catalog'），按 digest 变化才
 *      追加，天然只发一次；而系统提示词每轮重读，清单越长越贵。
 *   2. 技能是会自生长的（core 侧 /v3/skill/* 与提取链随时新增），手拼字符串
 *      永远落后一版；provider.list() 每次 collect 都现取。
 *   3. 宿主对目录条目做 name/description/invocation/source/provider 五重校验、
 *      跨 provider 去重、分层遮蔽，手拼字符串把这五层全部绕过。
 *
 * 契约（dsh-skill/src/index.ts）：
 *   - registerProvider(create: (control) => SkillProvider): () => void
 *     同步注册、返回 disposer；注册进**调用方 ctx 所属层** —— 传 agent.ctx 就是
 *     该 agent 独占（宿主 ScopedLayers），传插件根 ctx 就是全局可见。
 *   - provider.list(options) 返回 SkillCandidate[] 或 {candidates, complete}；
 *     options 只有 {cwd?, signal?}，**拿不到 agent id**，所以 agent 收口必须在
 *     注册时闭包捕获。
 *   - 校验项（validateCandidate）任何一条不满足会让整个 provider 被跳过：
 *     name 必须 /^[a-z0-9]+(?:-[a-z0-9]+)*$/；description 非空；invocation 两个
 *     布尔都在；source 是字符串；rank 是有限数；provider 必须等于注册名。
 *     所以这里宁可丢一条，也不让一条坏数据把整个目录打掉。
 *   - provider.get(candidate, options) 返回 SkillDefinition（含 content），宿主用
 *     renderSkillContent 统一渲染成 <skill_content>，插件不拼 XML。
 */

import type { LoggerLike } from './types.js';

/** 目录条目的最小形状（宿主 SkillCandidate 的子集，避免依赖宿主包）。 */
export interface CatalogCandidate {
  name: string;
  description: string;
  invocation: { modelInvocable: boolean; userInvocable: boolean };
  source: string;
  provider: string;
  rank: number;
  resourceBase?: { kind: 'opaque'; description: string };
  locator: string;
}

export interface CatalogDefinition extends CatalogCandidate {
  content: string;
}

/** 一个 agent 可见的库内技能（core /v3/skill/list 的一行）。 */
export interface AgentSkill {
  skillId: string;
  name: string;
  description: string;
  version?: number;
}

/** 一个 agent 可见的知识资源（core /v3/knowledge/list 的一行 + /tools/list 的清单）。 */
export interface AgentResource {
  knowledgeId: string;
  type: string;
  name: string;
  summary: string;
  serviceUrl: string;
  tools: { name: string; description: string; params: Record<string, unknown> }[];
}

export interface CatalogProviderDeps {
  /** 现取本 agent 可见的技能；抛错由 provider 层兜住（整条腿记 failed）。 */
  listSkills: () => Promise<AgentSkill[]>;
  /** 读一条技能的正文（skill_view 那条路）。 */
  readSkill: (skillId: string) => Promise<string | undefined>;
  /**
   * 现取本 agent 可见的知识资源（wiki / code-graph / 以后新增的类型）。
   * 省略 = 这条腿不接：目录只承载技能。默认就是省略（见 src/index.ts 的注册点），
   * 因为知识资源不是技能，塞进 <available_skills> 会让模型以为能像技能一样加载。
   */
  listResources?: () => Promise<AgentResource[]>;
  log?: LoggerLike;
}

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 把任意标识压成宿主认识的 kebab-case（不合法就返回空串，调用方丢弃）。 */
export function toSkillName(raw: string): string {
  const slug = String(raw)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .replace(/-{2,}/gu, '-');
  return SKILL_NAME.test(slug) ? slug : '';
}

/**
 * 知识资源的目录名：`<type 前缀>-<资源名>`。
 *
 * 为什么带 type 前缀：同一个 team 的 wiki 与 code-graph 可以同名（scm-standards
 * 两边都有），不带前缀会在宿主目录里撞名、后到的那条被丢掉（collectLayer 同层
 * 同名先到先赢）。
 */
export function resourceSkillName(resource: Pick<AgentResource, 'type' | 'name'>): string {
  const type = toSkillName(resource.type === '' ? 'knowledge' : resource.type);
  if (type === '') return '';
  const name = toSkillName(resource.name);
  if (name === '') return '';
  return 'kb-' + type + '-' + name;
}

/** 一条知识资源的正文：它是什么、能用哪些工具查、怎么查。 */
export function renderResourceContent(resource: AgentResource): string {
  const head = '知识资源「' + resource.name + '」（type=' + resource.type + '）';
  const summary = resource.summary.trim();
  const lines: string[] = [head + (summary === '' ? '' : '：' + summary), ''];
  if (resource.tools.length === 0) {
    lines.push('这个资源没有公开工具清单，用 knowledge_search 按关键词检索它。');
    return lines.join('\n');
  }
  lines.push('可用工具（knowledge_read 传 tool_name，knowledge_id 传 ' + resource.knowledgeId + '）：');
  for (const tool of resource.tools) {
    const params = Object.keys(tool.params ?? {});
    const sig = params.length === 0 ? '' : '（参数：' + params.join(', ') + '）';
    lines.push('- ' + tool.name + sig + (tool.description.trim() === '' ? '' : ' — ' + tool.description.trim()));
  }
  return lines.join('\n');
}

/**
 * 造一个宿主 skill provider。
 *
 * 两条腿（技能 / 知识资源）各自独立取数：一条挂了不影响另一条，但**不吞错**——
 * 失败的那条腿在日志里点名，且 complete=false 让宿主不要缓存这版目录。
 */
export function createCatalogProvider(
  deps: CatalogProviderDeps,
  provider: string,
  source: string,
  rank: number,
): {
  name: string;
  list: (options?: { signal?: AbortSignal }) => Promise<{ candidates: CatalogCandidate[]; complete: boolean }>;
  get: (candidate: CatalogCandidate) => Promise<CatalogDefinition | undefined>;
} {
  const seen = new Set<string>();
  const resources = new Map<string, AgentResource>();

  return {
    name: provider,
    async list(options = {}) {
      const signal = options.signal;
      const resourceLeg = deps.listResources;
      const [skills, resourcesList] = await Promise.all([
        deps.listSkills().catch((error: unknown) => {
          deps.log?.warn?.('agemem: catalog skill leg failed', error);
          return undefined;
        }),
        resourceLeg === undefined
          ? Promise.resolve<AgentResource[]>([])
          : resourceLeg().catch((error: unknown) => {
              deps.log?.warn?.('agemem: catalog knowledge leg failed', error);
              return undefined;
            }),
      ]);
      if (signal?.aborted === true) return { candidates: [], complete: false };
      seen.clear();
      resources.clear();
      const candidates: CatalogCandidate[] = [];
      for (const skill of skills ?? []) {
        const name = toSkillName(skill.name);
        const description = skill.description.trim();
        // 一条坏数据只丢自己：宿主的 validateCandidate 会打掉整个 provider。
        if (name === '' || description === '') continue;
        if (seen.has(name)) continue;
        seen.add(name);
        candidates.push({
          name,
          description,
          invocation: { modelInvocable: true, userInvocable: true },
          source,
          provider,
          rank,
          locator: 'skill:' + skill.skillId,
        });
      }
      for (const resource of resourcesList ?? []) {
        const name = resourceSkillName(resource);
        if (name === '' || seen.has(name)) continue;
        seen.add(name);
        resources.set(name, resource);
        candidates.push({
          name,
          description: (resource.summary.trim() === '' ? resource.type + ' 知识资源' : resource.summary.trim()).slice(0, 400),
          invocation: { modelInvocable: true, userInvocable: true },
          source,
          provider,
          rank,
          resourceBase: { kind: 'opaque', description: 'Knowledge resource served by ' + resource.serviceUrl },
          locator: 'resource:' + resource.knowledgeId,
        });
      }
      const complete = skills !== undefined && resourcesList !== undefined;
      deps.log?.debug?.('agemem: catalog listed', {
        skills: skills?.length ?? -1,
        resources: resourcesList?.length ?? -1,
        candidates: candidates.length,
        complete,
      });
      return { candidates, complete };
    },
    async get(candidate) {
      const locator = candidate.locator ?? '';
      if (locator.startsWith('skill:')) {
        const content = await deps.readSkill(locator.slice('skill:'.length));
        if (content === undefined || content.trim() === '') return undefined;
        return { ...candidate, content };
      }
      if (locator.startsWith('resource:')) {
        const resource = resources.get(candidate.name);
        if (resource === undefined) return undefined;
        return { ...candidate, content: renderResourceContent(resource) };
      }
      return undefined;
    },
  };
}
