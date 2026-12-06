import type { AgememContext, PromptSectionOptions } from '../../src/types.js';

/**
 * Minimal fake host context: captures listeners and section registrations, and
 * exposes `emit` so tests can drive the plugin the way the host does.
 */
export interface FakeContext {
  ctx: AgememContext;
  listeners: Map<string, Array<(...args: any[]) => unknown>>;
  /** Registration options per listener, so a test can assert `{ global: true }`. */
  listenerOptions: Map<string, Array<{ prepend?: boolean; global?: boolean } | undefined>>;
  sections: PromptSectionOptions[];
  logs: string[];
  /** Structured log calls: `logs` renders parts with String(), so a debug
   * payload (an object) shows as [object Object]; assert fields here instead. */
  rawLogs: Array<{ level: string; parts: unknown[] }>;
  services: Record<string, unknown>;
  emit(event: string, ...args: any[]): unknown;
  listenerCount(event: string): number;
  firstListener(event: string): ((...args: any[]) => unknown) | undefined;
  sectionText(): string;
  dispose(): void;
}

export function createFakeContext(options?: {
  services?: Record<string, unknown>;
  sectionOrder?: number;
  withLogger?: boolean;
  /**
   * 2026-12-04：declined 注入面测试需要驱动 chip 的 choose 路由。identity-control
   * 走 ctx.inject(['webServer'], sub => sub.webServer.register(route))，fake ctx
   * 默认没有 inject（identity-control 落 debug 分支）。给出 webServer mock 时才
   * 注入 inject，路由被 register 收进调用方的收集器。
   */
  webServer?: { register: (route: unknown) => unknown };
}): FakeContext {
  const listeners = new Map<string, Array<(...args: any[]) => unknown>>();
  const listenerOptions = new Map<string, Array<{ prepend?: boolean; global?: boolean } | undefined>>();
  const sections: PromptSectionOptions[] = [];
  const logs: string[] = [];
  const rawLogs: Array<{ level: string; parts: unknown[] }> = [];
  const services = options?.services ?? {};

  const record = (level: string, parts: unknown[]): number => {
    rawLogs.push({ level, parts });
    return logs.push(level + ' ' + parts.map(String).join(' '));
  };

  const logger = options?.withLogger === false
    ? undefined
    : {
        debug: (...parts: unknown[]) => record('debug', parts),
        info: (...parts: unknown[]) => record('info', parts),
        warn: (...parts: unknown[]) => record('warn', parts),
      };

  const ctx: AgememContext = {
    systemPrompt: {
      section(sectionOptions: PromptSectionOptions) {
        sections.push(sectionOptions);
        return () => {
          const index = sections.indexOf(sectionOptions);
          if (index >= 0) sections.splice(index, 1);
        };
      },
      getSectionOrder(name: string) {
        return name === 'DEPLOYMENT_PERSONA_SUFFIX' ? (options?.sectionOrder ?? 10200) : 0;
      },
    },
    on(
      event: string,
      listener: (...args: any[]) => unknown,
      options?: { prepend?: boolean; global?: boolean },
    ) {
      const bucket = listeners.get(event) ?? [];
      bucket.push(listener);
      listeners.set(event, bucket);
      const optionBucket = listenerOptions.get(event) ?? [];
      optionBucket.push(options);
      listenerOptions.set(event, optionBucket);
      return () => {
        const current = listeners.get(event) ?? [];
        const index = current.indexOf(listener);
        if (index >= 0) current.splice(index, 1);
      };
    },
    logger,
    reflect: {
      get(serviceName: string) {
        return services[serviceName];
      },
    },
    ...(options?.webServer !== undefined
      ? {
          inject: (
            deps: unknown,
            callback: (sub: { webServer?: unknown; effect?: (factory: () => unknown, note: string) => void }) => unknown,
          ) => {
            callback({
              webServer: options.webServer,
              // identity-control 对每条路由都走 effect(factory, note)；fake 直接执行。
              effect: (factory: () => unknown) => {
                void factory();
              },
            });
          },
        }
      : {}),
  };

  return {
    ctx,
    listeners,
    listenerOptions,
    sections,
    logs,
    rawLogs,
    services,
    emit(event: string, ...args: any[]) {
      let result: unknown;
      for (const listener of listeners.get(event) ?? []) result = listener(...args);
      return result;
    },
    listenerCount(event: string) {
      return (listeners.get(event) ?? []).length;
    },
    firstListener(event: string) {
      const bucket = listeners.get(event) ?? [];
      if (bucket.length <= 1) return bucket[0];
      // The plugin now registers TWO pre-step listeners (the identity picker
      // task-117 and the volatile block). Handing back only the first one
      // silently skipped the volatile injection in every test that drove a
      // step, so a multi-listener event is composed the way the host runs it:
      // listener 1 -> next() -> listener 2 -> ... -> the caller's next().
      return (...args: any[]) => {
        const [payload, terminal] = args;
        let index = 0;
        const step = async (): Promise<unknown> => {
          const listener = bucket[index];
          if (listener === undefined) return typeof terminal === 'function' ? terminal() : terminal;
          index += 1;
          return listener(payload, step);
        };
        return step();
      };
    },
    sectionText(context?: unknown) {
      const last = sections[sections.length - 1];
      if (!last) return '';
      // task-32: the host calls the getter with `{ agent, scope, signal }`, so
      // tests must be able to pass that context through verbatim.
      return typeof last.text === 'function' ? (last.text as (c?: unknown) => string)(context) : last.text;
    },
    dispose() {
      listeners.clear();
      sections.length = 0;
    },
  };
}

/**
 * Drive one `system-prompt/assemble` waterfall the way the host does: the
 * listeners run in registration order, each calling `next()`, and the LAST
 * returned value is what `renderPrompt` would consume.
 */
export async function runAssemble(
  listener: (...args: any[]) => unknown,
  assembled: unknown,
  context: unknown,
): Promise<any> {
  return await listener(assembled, context, async () => assembled);
}

/** Run an agent/pre-step waterfall listener with a canned `next()`. */
export async function runPreStep(
  listener: (...args: any[]) => unknown,
  payload: Record<string, unknown>,
  nextResult: unknown,
): Promise<any> {
  return await listener(payload, async () => nextResult);
}
