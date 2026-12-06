import type { AgememConfig } from '../config.js';
import type { MemoryClient } from '../memory-client.js';
import type { SkillClient } from '../skill-client.js';
import type { LoggerLike, ToolDefinitionShape } from '../types.js';

/**
 * Tool registration seam.
 *
 * Every capability ships its own tools in its own module and self-registers
 * here (`src/tools/recall.ts`, `src/tools/skills.ts`, and later knowledge), so
 * adding a capability never edits `src/index.ts`. `index.ts` only iterates
 * `enabledToolModules()` and calls `tools.register` per definition.
 *
 * The host's registration rules (measured, docs/ops/dsh-plugin-probe-report.md
 * and the task-69 lead-up): `parameters` must be a whole JSON Schema object
 * with `type: 'object'`; an optional property must OMIT `required` entirely
 * (`required: false` makes the host throw UNSUPPORTED_SCHEMA and drop the
 * whole tool); a name is registered once per process.
 */

/** The isolation triple one call should travel with (bound session first). */
export interface ToolIdentity {
  teamId: string;
  userId?: string;
  agentId?: string;
  serviceId?: string;
}

export interface ToolModuleDeps {
  client: MemoryClient;
  config: AgememConfig;
  log?: LoggerLike;
  /** Absent until the skill surface is wired (and in unit tests). */
  skillClient?: SkillClient;
  /** Current session id; used by tools that act on this session (skill_extract). */
  sessionId?: () => string | undefined;
  /**
   * Which tenant/agent this particular call belongs to.
   *
   * 工具是跨会话复用的，而身份按会话绑定 —— 挂载时拍一个静态快照，等于让第一个
   * 会话的租户渗进后面所有会话（实测后果：config.server.teamId 为空时知识资源
   * 一条都取不到）。所以这里是**现问**的函数，不是对象；空 teamId（显式不关联）
   * 返回 undefined，调用方据此当成「没有身份」。
   *
   * 参数是这次调用所在会话 id（2026-11-27 用户 m01874「单一身份注入」）：不给就
   * 由实现决定用哪个会话。实现方是 index.ts 的 identityOf —— 插件里唯一一份
   * 身份解析，memory 客户端、人格卡、volatile、工具、wiki 段全走它。
   */
  identity?: (sessionId?: string) => ToolIdentity | undefined;
}

export interface ToolModule {
  /** Module name for logs; also the key for re-registration. */
  name: string;
  /** When false the module's tools are not built at all (no network, no cost). */
  enabled(config: AgememConfig): boolean;
  /** Built lazily, so a disabled module never allocates a schema. */
  build(deps: ToolModuleDeps): ToolDefinitionShape[];
}

const modules: ToolModule[] = [];

export function registerToolModule(module: ToolModule): void {
  const name = typeof module?.name === 'string' ? module.name.trim() : '';
  if (name === '') throw new Error('tool module name must be a non-empty string');
  if (typeof module.enabled !== 'function') throw new Error(`tool module ${name}: enabled must be a function`);
  if (typeof module.build !== 'function') throw new Error(`tool module ${name}: build must be a function`);
  const existing = modules.findIndex((entry) => entry.name === name);
  if (existing >= 0) modules.splice(existing, 1);
  modules.push({ ...module, name });
}

export function toolModules(): ToolModule[] {
  return [...modules];
}

/** Modules whose switch is on for this config, in registration order. */
export function enabledToolModules(config: AgememConfig): ToolModule[] {
  return modules.filter((module) => {
    try {
      return module.enabled(config) === true;
    } catch {
      return false;
    }
  });
}
