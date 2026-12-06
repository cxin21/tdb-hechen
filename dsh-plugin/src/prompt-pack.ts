/**
 * P7 注入面的第二半：人格段之后的【长期记忆场景索引】。
 *
 * 用户裁决（2026-11-25）：系统提示词只注册**一段**，段落内部是分节 MD。
 * 人格九节（含【关于对面】）由 Core 渲染（GET /v3/soul/card 的 `prompt`），
 * 这一段由插件补上；后面这一块的数据是团队级的（场景索引），与具体会话无关，
 * 所以单独缓存，按团队刷新，不跟着卡版本抖动。
 *
 * 2026-11-26 改动（两件）：【关于对面】不再是插件的活 —— 插件原来把 L2 场景索引
 * 整段塞进 `## 【关于对面】` 底下，而 L2 段自带 `## 长期记忆 · 场景索引（L2）`
 * 标题，于是出现「一个空标题下挂二级标题」的难看形状。现在对面的事由 Core 的
 * 十节人格负责，场景索引**原样**留下（它自带标题，不再包一层）。
 * 同一天第二件：【工具注入】整段撤出系统提示词 —— 技能清单改由宿主的
 * `<available_skills>` 目录承载（registerProvider，见 src/skill-provider.ts），
 * 知识资源清单不再注入（工具仍在，模型靠 knowledge_search 发现）。所以这里
 * 只剩 scenes 一块。
 *
 * 与 HeadPack 同一条纪律：`current()` 是**同步**的，只读缓存；取数是
 * `refresh()` 的事。宿主渲染系统提示词时是同步求值每个 section 的，异步内容
 * 在那一刻根本拿不到 —— 所以这里绝不在 getter 里 await。
 */
import type { LoggerLike } from './types.js';

/** 缓存多久重取一次（默认 5 分钟，与 head pack 同档）。 */
const DEFAULT_REFRESH_MS = 5 * 60 * 1000;

export interface PromptPackParts {
  /** 长期记忆场景索引：核心 head-pack 已渲染好、自带 `## 长期记忆 · 场景索引（L2）`
   *  标题，所以原样接进来，不在这上面再套一个标题。空串=这一块不出现。 */
  scenes: string;
}

export interface PromptPackOptions {
  /** 取一次正文。抛错按「这一块这次为空」处理，绝不清掉上一版。 */
  fetchParts: () => Promise<PromptPackParts>;
  refreshMs?: number;
  log?: LoggerLike;
}

export interface PromptPackHandle {
  /** 同步读：拼好的文本（可能为空串）。 */
  current(): string;
  /** 上一版正文（不触发刷新），供冷启动等待与诊断用。 */
  peek(): string;
  /** 后台刷新（并发共享同一份 in-flight）。 */
  refresh(): Promise<void>;
  /** 缓存过期就触发刷新（不 await）。 */
  ensureFresh(): void;
  invalidate(): void;
  /** 诊断：上一版正文的字符数。 */
  describe(): string;
}

/** 把正文拼成注入用的尾段；空则返回空串。 */
export function renderPromptPack(parts: PromptPackParts): string {
  // scenes 自带二级标题（## 长期记忆 · 场景索引（L2）），所以不加 wrapper；
  // 再套一层就会出现「空标题下挂二级标题」。
  return parts.scenes.trim();
}

/**
 * 人格九节 + 尾段的拼法。getter 与 assemble 修复钩子必须用同一个函数，
 * 否则修出来的那一段和正常渲染的那一段字面不同（多一个空行都算不同）。
 */
export function composePromptText(promptText: string, tail: string): string {
  const trimmed = tail.trim();
  if (promptText === '') return trimmed;
  return trimmed === '' ? promptText : promptText + '\n\n' + trimmed;
}

export function createPromptPack(options: PromptPackOptions): PromptPackHandle {
  const refreshMs = options.refreshMs ?? DEFAULT_REFRESH_MS;
  let rendered = '';
  let fetchedAt = 0;
  let parts: PromptPackParts = { scenes: '' };
  let inflight: Promise<void> | undefined;

  const refresh = async (): Promise<void> => {
    if (inflight !== undefined) return inflight;
    inflight = (async (): Promise<void> => {
      try {
        const next = await options.fetchParts();
        // 失败折成空串由 fetcher 自己做；这里只拒绝坏形状。
        const scenes = typeof next.scenes === 'string' ? next.scenes : '';
        // 2026-11-27（前缀稳定性）：这一段在 system prompt 的**末尾**，它一变，
        // 宿主的前缀缓存从这一字节起全部失效——连整段对话历史一起重新 prefill。
        // 实测生产：同卡同版本下尾段会在「满值 ↔ 空串」之间来回跳（1391 = 卡的
        // 字符数，即尾段整段消失），间隔中位数 167s。根因是取数偶发失败/超时
        // 被折成 `{scenes:''}`（**成功的空结果**，走不到下面的 catch）。
        // 场景索引是累加型的：拿到过非空之后，空结果只能是这一轮没取到，
        // 不是「场景没了」。所以保留上一版，宁可这一轮旧一点，也不让前缀抖动。
        if (scenes === '' && rendered !== '') {
          options.log?.debug?.('agemem: prompt pack fetch returned empty; keeping the previous tail', {
            previousChars: rendered.length,
          });
          return;
        }
        parts = { scenes };
        rendered = renderPromptPack(parts);
        fetchedAt = Date.now();
        options.log?.debug?.('agemem: prompt pack composed', {
          scenes: parts.scenes.length,
          chars: rendered.length,
        });
      } catch (error) {
        // 保留上一版：这一块挂了不该把已经在提示词里的场景索引一起撕掉。
        options.log?.debug?.('agemem: prompt pack fetch failed; keeping the previous tail', error);
      }
    })().finally(() => {
      inflight = undefined;
    });
    return inflight;
  };

  return {
    current: (): string => rendered,
    peek: (): string => rendered,
    refresh,
    ensureFresh: (): void => {
      if (fetchedAt === 0 || Date.now() - fetchedAt >= refreshMs) void refresh();
    },
    invalidate: (): void => {
      fetchedAt = 0;
    },
    describe: (): string => 'scenes=' + String(parts.scenes.length),
  };
}
