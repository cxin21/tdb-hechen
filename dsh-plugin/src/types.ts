/**
 * Minimal structural types for the DeepSeek Harness (dsh) host surface this
 * plugin touches. Deliberately local: the plugin must load even when the host
 * peer packages are not importable, and these shapes were verified against the
 * live host in docs/ops/dsh-plugin-probe-report.md.
 */

export interface HostMessageSource {
  kind?: string;
  [key: string]: unknown;
}

export interface HostMessage {
  id?: string;
  role?: string;
  source?: HostMessageSource;
  content?: unknown;
  [key: string]: unknown;
}

export interface PromptSectionOptions {
  name: string;
  order: number;
  /**
   * The host calls a function section as `text({ agent, scope, signal })`
   * (dsh-agent: `assembleContextFor`), and `agent.id === agent.session.id` is
   * enforced by `AgentRegistry.enter()` — that throw is the reason a section can
   * resolve its own session (task-32).
   */
  text: string | ((context?: unknown) => string);
  interpolate?: boolean;
  complete?: boolean;
}

export interface SystemPromptService {
  section(options: PromptSectionOptions): () => void;
  getSectionOrder?(name: string): number;
  context?(options: { name: string; order: number; text: string }): () => void;
}

export interface ToolResultBlock {
  type: 'text';
  text: string;
}

export interface ToolDefinitionShape {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: {
    schema: unknown;
    render(args: Record<string, unknown>, value: unknown): ToolResultBlock[];
  };
  execute(args: Record<string, unknown>, exec?: unknown): Promise<unknown>;
}


export interface ToolsService {
  register(definition: unknown): () => void;
}

export interface LoggerLike {
  debug?(...args: unknown[]): void;
  info?(...args: unknown[]): void;
  warn?(...args: unknown[]): void;
}

export interface PreStepDecision {
  kind?: string;
  messages?: HostMessage[];
  [key: string]: unknown;
}

export interface SessionLike {
  id?: string;
  [key: string]: unknown;
}

export interface AgentLike {
  session?: SessionLike;
  [key: string]: unknown;
}

export interface SessionEventLike {
  type?: string;
  seq?: number;
  data?: Record<string, any>;
}

export interface WebServerRoute {
  kind?: string;
  path: string;
  handler: (req: any, res: any) => unknown;
}

export interface WebServerService {
  register(route: WebServerRoute): () => void;
}

/**
 * `inject` is the host's own sub-context form used by every bundle that touches
 * a service that may not be mounted yet (`ctx.inject(['webServer'], sub => …)`).
 * Optional: a host build without it simply has no same-origin route surface, and
 * the loopback control server is the fallback.
 */
export interface InjectScope {
  webServer?: WebServerService;
  effect?: (factory: () => unknown, label?: string) => unknown;
  [key: string]: unknown;
}

/**
 * 宿主 skill 注册表的最小形状（@deepseek-ai/dsh-skill 的 SkillRegistry）。
 *
 * 只要 registerProvider 一项：本插件用它把「这个 agent 现在看得见哪些库内技能」
 * 交给宿主自己的 <available_skills> 目录，而不是手拼字符串塞进系统提示词。
 *
 * 作用域由**调用方 ctx** 决定：宿主 registerProvider 内部 `this.layers.effect(
 * this.ctx, …)`，而 cordis 把服务方法里的 `this.ctx` 重绑到调用方 ctx，所以传
 * agent.ctx 注册就落进该 agent 的层（ScopedLayers），传插件根 ctx 就是全局。
 */
export interface SkillsService {
  registerProvider(create: (control: { signal: AbortSignal; invalidate: () => void }) => {
    name: string;
    list: (options: { cwd?: string; signal?: AbortSignal }) => Promise<unknown>;
    get: (candidate: any, options: { cwd?: string; signal?: AbortSignal }) => Promise<unknown>;
  }): () => void;
}

export interface AgememContext {
  systemPrompt: SystemPromptService;
  on(
    event: string,
    listener: (...args: any[]) => unknown,
    /**
     * `global` is cordis' own escape from the scope filter: a listener registered
     * here (the plugin root scope) does not see events dispatched on an agent
     * sub-scope without it, and `system-prompt/assemble` is dispatched on the
     * agent scope. See `src/index.ts` §1b for why that hook exists at all.
     */
    options?: { prepend?: boolean; global?: boolean },
  ): () => void;
  logger?: LoggerLike;
  reflect?: { get(name: string, strict?: boolean): unknown };
  inject?: (deps: string[] | string, callback: (sub: InjectScope) => unknown) => unknown;
}
