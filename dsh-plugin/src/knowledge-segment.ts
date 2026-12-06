import type { SegmentHealth } from './segment-health.js';
import { DEFAULT_ALLOWED_SCHEMES, DEFAULT_MAX_RESPONSE_BYTES, fetchJsonCapped } from './http-capped.js';
/**
 * Team knowledge resources + the two-step tool bridge.
 *
 * The core already exposes the resource list (POST /v3/knowledge/list,
 * MemoryCore/src/gateway/knowledge-handlers.ts) and every resource is a
 * self-describing tool service (MemoryKnowledge, 8421):
 *
 *   POST {service_url}/tools/list  {knowledge_id}                 -> {code, data:{tools:[{name,description,params}]}}
 *   POST {service_url}/tools/call  {knowledge_id, tool_name, params} -> {code, data}
 *
 * `knowledge_id` travels in the BODY, never in the URL path: the service is
 * resource-agnostic and routes on the payload (measured 2026-11-01 against
 * 8421/v3/tools/list -> 8 tools: get_info, search, list_pages, read_page,
 * wiki_fetch, get_graph, list_raw, read_raw).
 *
 * 2026-11-26：**注入段已撤出**。【工具注入】整段（六行通道说明 +
 * <available_skills> + <knowledge_tools>）不再拼进提示词，技能清单一律交给宿主
 * 的 skill catalog（src/skill-provider.ts 注册的 provider）。所以这个文件现在只
 * 剩两件事：把 /v3/knowledge/list 的原始载荷收敛成可调用的 KnowledgeResource，
 * 以及给 knowledge_search / knowledge_read 两个工具做传输与解析。
 *
 * Failure policy: fail-open. Every error path returns a structured reason
 * (transport / http_<status> / bad_envelope / bad_payload / bad_scheme /
 * too_large / circuit_open) and never throws: a knowledge outage must not break
 * the host turn.
 *
 * Transport (task-101): the tool service is reached through
 * fetchJsonCapped (src/http-capped.ts:131) — scheme-gated BEFORE any socket and
 * byte-capped while reading, so a `service_url` that core hands back as
 * file:/data:/javascript: is refused unread (zero fetch) instead of being
 * requested. The breaker (src/segment-health.ts) always wraps that call, never
 * the other way around.
 */

/** Core route that lists a team's knowledge resources. */
export const KNOWLEDGE_LIST_PATH = '/v3/knowledge/list';
/** Service-level discovery endpoints, appended to a resource's service_url. */
export const KNOWLEDGE_TOOLS_LIST_SUFFIX = '/tools/list';
export const KNOWLEDGE_TOOLS_CALL_SUFFIX = '/tools/call';

/**
 * Schemes a resource's service_url may use (task-101).
 *
 * Single source of truth is src/http-capped.ts:30 — a knowledge service is
 * reached over the network or not at all; file:/data:/javascript: URLs that a
 * compromised or misconfigured core could return must never reach fetch().
 */
export const KNOWLEDGE_ALLOWED_SCHEMES: readonly string[] = DEFAULT_ALLOWED_SCHEMES;

/** True when `raw` is an absolute http(s) URL, i.e. safe to fetch (task-101). */
export function isAllowedKnowledgeServiceUrl(raw: unknown): boolean {
  const url = oneLine(raw);
  if (url === '') return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return KNOWLEDGE_ALLOWED_SCHEMES.includes(parsed.protocol);
}

/** One resource as /v3/knowledge/list serializes it. */
export interface KnowledgeResource {
  knowledgeId: string;
  /** 'wiki' | 'code-graph' | anything the service adds later. */
  type: string;
  name: string;
  /** Base URL of the tool service, e.g. http://127.0.0.1:8421/v3. */
  serviceUrl: string;
  summary: string;
  status?: string;
}

/** One tool as {service_url}/tools/list serializes it (params is a JSON-Schema-ish map). */
export interface KnowledgeToolSpec {
  name: string;
  description: string;
  params: Record<string, unknown>;
}

export interface KnowledgeSegmentConfig {
  enabled: boolean;
  /** Hard cap for the whole block, in code points; 0 = inject nothing. */
  maxChars: number;
  /** How many resources may be rendered at most (1..32). */
  maxResources: number;
  /** Per-call budget for the list round trip. */
  timeoutMs: number;
  /** Tenant routing key sent as x-tdai-service-id; empty = caller's default. */
  serviceId?: string;
}

/**
 * Defaults per the ticket. Deliberately NOT in src/config.ts: dsh-plugin owns
 * the plugin's config surface no longer carries a knowledge subtree (the
 * injection segment retired on 2026-11-26).
 */
export const DEFAULT_KNOWLEDGE_SEGMENT_CONFIG: KnowledgeSegmentConfig = {
  enabled: true,
  maxChars: 3000,
  maxResources: 8,
  timeoutMs: 2500,
};

/** Clamp windows: a bad config snaps instead of breaking a turn. */
export const KNOWLEDGE_SEGMENT_LIMITS = {
  maxChars: { min: 0, max: 20_000 },
  maxResources: { min: 1, max: 32 },
  timeoutMs: { min: 100, max: 30_000 },
} as const;

/** Result payload cap for the tools (measured: one wiki_fetch page is <=4000 chars). */
export const KNOWLEDGE_TOOL_RESULT_MAX_CHARS = 12_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneLine(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** n code points of text, with an ellipsis when it had to cut. */
export function cropCodePoints(text: string, max: number): string {
  const cps = Array.from(text);
  if (cps.length <= max) return text;
  if (max <= 1) return max <= 0 ? '' : '…';
  return cps.slice(0, max - 1).join('') + '…';
}

/**
 * Normalise the list payload into resources.
 *
 * Ordering is the core's own (it already sorts stable); the plugin keeps it and
 * only drops rows that cannot be rendered/called: no id, no service_url, or a
 * service_url whose scheme is not http(s) (task-101). Rejection happens HERE,
 * at the data boundary, so every consumer of a KnowledgeResource — the injected
 * block, knowledge_search, knowledge_read, the tools/list leg — can only ever
 * see a fetchable URL. `onReject` exists for the caller's diagnostics; it is
 * never called for a row that merely lacked an id.
 */
export function selectKnowledgeResources(
  raw: unknown,
  maxResources: number,
  onReject?: (rejected: { knowledgeId: string; serviceUrl: string; reason: string }) => void,
): KnowledgeResource[] {
  if (!Array.isArray(raw)) return [];
  const limit = clampInt(maxResources, DEFAULT_KNOWLEDGE_SEGMENT_CONFIG.maxResources, 0, KNOWLEDGE_SEGMENT_LIMITS.maxResources.max);
  if (limit === 0) return [];
  const out: KnowledgeResource[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const knowledgeId = oneLine(item.knowledge_id ?? item.knowledgeId);
    const serviceUrl = oneLine(item.service_url ?? item.serviceUrl);
    if (knowledgeId === '' || serviceUrl === '') continue;
    // Scheme gate BEFORE the dedupe mark: a bad-scheme row must not shadow a
    // later, callable duplicate of the same knowledge_id.
    if (!isAllowedKnowledgeServiceUrl(serviceUrl)) {
      onReject?.({ knowledgeId, serviceUrl, reason: 'bad_scheme' });
      continue;
    }
    if (seen.has(knowledgeId)) continue;
    seen.add(knowledgeId);
    out.push({
      knowledgeId,
      type: oneLine(item.type) || 'unknown',
      name: oneLine(item.name) || knowledgeId,
      serviceUrl: serviceUrl.replace(/\/+$/u, ''),
      summary: oneLine(item.summary),
      ...(oneLine(item.status) !== '' ? { status: oneLine(item.status) } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** One unwrapped core envelope (MemoryClient.v3's shape, minus the generic parameter). */
export interface KnowledgeCoreResult {
  ok: boolean;
  status?: number;
  reason?: string;
  data?: unknown;
  code?: number;
  message?: string;
}

/**
 * Transport seam for the resource list. Non-generic on purpose: every caller
 * here treats `data` as unknown and narrows it itself, and a generic alias
 * would refuse the plain `(path, body) => client.v3<unknown>(...)` adapter.
 */
export type KnowledgeCoreCaller = (
  path: string,
  body: Record<string, unknown>,
  options?: { timeoutMs?: number; extraHeaders?: Record<string, string> },
) => Promise<KnowledgeCoreResult>;

/** Raw HTTP seam for the tool service (a different host/port than the core). */
export type KnowledgeHttpRequest = (
  url: string,
  body: Record<string, unknown>,
  options: {
    timeoutMs: number;
    serviceId?: string;
    /** Response byte cap; defaults to DEFAULT_MAX_RESPONSE_BYTES (2 MiB). */
    maxBytes?: number;
  },
) => Promise<{ status: number; json?: unknown; error?: string }>;

export interface KnowledgeToolCallResult {
  ok: boolean;
  /**
   * disabled | bad_tool | bad_scheme | too_large | transport | http_<status> |
   * bad_envelope | bad_payload | circuit_open
   */
  reason?: string;
  code?: number;
  message?: string;
  data?: unknown;
  ms: number;
  /** Tools-leg breaker state at completion; absent when unwired. */
  health?: string;
}

/**
 * Map a transport-level error token onto the tools-leg reason vocabulary.
 *
 * `bad_scheme`/`bad_url` mean "we refused to dial", `too_large` means "the peer
 * answered with a body we will not hold", `bad_json` means "answered, but not
 * with JSON". Collapsing these into transport would re-hide exactly the
 * distinction the ticket asks for (cf. the http_0 bug fixed in task-98).
 */
function reasonFromRequestError(error: string): string {
  if (error === 'bad_scheme' || error === 'bad_url') return 'bad_scheme';
  if (error === 'too_large') return 'too_large';
  if (error === 'bad_json') return 'bad_payload';
  if (error === 'timeout') return 'timeout';
  return 'transport';
}

/**
 * Default transport: capped, scheme-gated POST with no credential
 * (8421 accepted an x-tdai-service-id header only, measured 2026-11-01).
 *
 * Task-101: this used to be `await response.text()` with no cap and no scheme
 * check, on a URL that came straight out of a core response. It now goes
 * through fetchJsonCapped (src/http-capped.ts:131), which refuses a
 * non-http(s) URL BEFORE calling fetch and cancels the read at the byte cap.
 * The union is folded back into the {status, json?, error?} shape so the
 * breaker and the callers keep their single failure-ordering path.
 */
export const defaultKnowledgeRequest: KnowledgeHttpRequest = async (url, body, options) => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const serviceId = typeof options.serviceId === 'string' ? options.serviceId.trim() : '';
  if (serviceId !== '') headers['x-tdai-service-id'] = serviceId;
  const result = await fetchJsonCapped(
    url,
    { method: 'POST', headers, body: JSON.stringify(body) },
    {
      maxBytes: typeof options.maxBytes === 'number' ? options.maxBytes : DEFAULT_MAX_RESPONSE_BYTES,
      timeoutMs: Math.max(100, options.timeoutMs),
      allowSchemes: KNOWLEDGE_ALLOWED_SCHEMES,
    },
  );
  switch (result.kind) {
    case 'ok':
      return { status: 200, json: result.json };
    case 'http': {
      // A rejected request can still carry a (capped) JSON envelope; keep it so
      // the caller can tell bad_envelope from a bare 4xx.
      let json: unknown;
      try {
        json = JSON.parse(result.text);
      } catch {
        json = undefined;
      }
      return { status: result.status, ...(json !== undefined ? { json } : {}) };
    }
    case 'too_large':
      return { status: 0, error: 'too_large' };
    case 'bad_scheme':
      return { status: 0, error: 'bad_scheme' };
    case 'bad_url':
      return { status: 0, error: 'bad_url' };
    case 'timeout':
      return { status: 0, error: 'timeout' };
    case 'bad_json':
      return { status: 0, error: 'bad_json' };
    default:
      return { status: 0, error: 'transport: ' + result.reason };
  }
};

/**
 * Execute one tool on a knowledge service: POST {service_url}/tools/call.
 *
 * `knowledge_id` stays in the body (a path form 404s: the endpoint is
 * service-level, not resource-scoped). HTTP failures and envelope failures are
 * reported separately, because the caller retries them differently.
 */
export async function executeKnowledgeTool(deps: {
  request?: KnowledgeHttpRequest;
  serviceUrl: string;
  knowledgeId: string;
  tools?: KnowledgeToolSpec[];
  toolName: string;
  params?: Record<string, unknown>;
  serviceId?: string;
  timeoutMs?: number;
  /** Response byte cap for the tools leg; defaults to 2 MiB (src/http-capped.ts:26). */
  maxBytes?: number;
  /** Optional TOOLS-LEG breaker (task-98); separate from the core leg on purpose. */
  health?: SegmentHealth;
}): Promise<KnowledgeToolCallResult> {
  const started = Date.now();
  const serviceUrl = oneLine(deps.serviceUrl).replace(/\/+$/u, '');
  const knowledgeId = oneLine(deps.knowledgeId);
  const toolName = oneLine(deps.toolName);
  if (serviceUrl === '' || knowledgeId === '' || toolName === '') {
    return { ok: false, reason: 'bad_tool', ms: 0 };
  }
  if (Array.isArray(deps.tools) && deps.tools.length > 0 && !deps.tools.some((tool) => tool.name === toolName)) {
    return { ok: false, reason: 'bad_tool', ms: 0 };
  }
  const request = deps.request ?? defaultKnowledgeRequest;
  const timeoutMs = clampInt(
    deps.timeoutMs,
    DEFAULT_KNOWLEDGE_SEGMENT_CONFIG.timeoutMs,
    KNOWLEDGE_SEGMENT_LIMITS.timeoutMs.min,
    KNOWLEDGE_SEGMENT_LIMITS.timeoutMs.max,
  );
  const health = deps.health;
  const healthNote = (): { health?: string } => (health !== undefined ? { health: health.describe() } : {});
  // Defence in depth (task-101): selectKnowledgeResources already rejects these,
  // but a caller may pass serviceUrl directly. Refused without a request, and
  // deliberately NOT counted as a breaker failure — a bad URL is a data defect,
  // not an outage (opening the circuit would hide the real cause).
  if (!isAllowedKnowledgeServiceUrl(serviceUrl)) {
    return { ok: false, reason: 'bad_scheme', ms: 0, ...healthNote() };
  }
  if (health !== undefined && !health.shouldAttempt()) {
    return { ok: false, reason: 'circuit_open', ms: 0, ...healthNote() };
  }
  let response: Awaited<ReturnType<KnowledgeHttpRequest>>;
  try {
    response = await request(
      serviceUrl + KNOWLEDGE_TOOLS_CALL_SUFFIX,
      { knowledge_id: knowledgeId, tool_name: toolName, params: isRecord(deps.params) ? deps.params : {} },
      {
        timeoutMs,
        ...(typeof deps.serviceId === 'string' && deps.serviceId !== '' ? { serviceId: deps.serviceId } : {}),
        ...(typeof deps.maxBytes === 'number' ? { maxBytes: deps.maxBytes } : {}),
      },
    );
  } catch (error) {
    health?.recordFailure('transport');
    return { ok: false, reason: 'transport', ms: Date.now() - started, ...healthNote() };
  }
  const ms = Date.now() - started;
  if (response === undefined || response === null || typeof response.status !== 'number' || response.status < 200 || response.status >= 300) {
    const status = response !== undefined && response !== null && typeof response.status === 'number' ? response.status : undefined;
    const errorText = response !== undefined && response !== null && typeof response.error === 'string' ? response.error : '';
    // A real HTTP status always wins; only status<=0 (no answer) is attributed
    // from the transport token, so http_404 / bad_scheme / too_large never blur.
    const reason = status !== undefined && status > 0
      ? 'http_' + status
      : errorText !== ''
        ? reasonFromRequestError(errorText)
        : 'transport';
    health?.recordFailure(reason);
    return { ok: false, reason, ms, ...healthNote() };
  }
  const envelope = isRecord(response.json) ? response.json : undefined;
  if (envelope === undefined) {
    health?.recordFailure('bad_payload');
    return { ok: false, reason: 'bad_payload', ms, ...healthNote() };
  }
  const code = typeof envelope.code === 'number' ? envelope.code : undefined;
  if (code !== undefined && code !== 0) {
    health?.recordFailure('bad_envelope');
    return {
      ok: false,
      reason: 'bad_envelope',
      code,
      message: oneLine(envelope.message),
      ms,
      ...healthNote(),
    };
  }
  if (!('data' in envelope)) {
    health?.recordFailure('bad_payload');
    return { ok: false, reason: 'bad_payload', ms, ...healthNote() };
  }
  health?.recordSuccess();
  return { ok: true, ms, ...(code !== undefined ? { code } : {}), data: envelope.data, ...healthNote() };
}

/** Parse {service_url}/tools/list payload into tool specs. */
export function parseToolList(raw: unknown): KnowledgeToolSpec[] {
  const tools = isRecord(raw) && Array.isArray(raw.tools) ? raw.tools : [];
  const out: KnowledgeToolSpec[] = [];
  for (const tool of tools) {
    if (!isRecord(tool)) continue;
    const name = oneLine(tool.name);
    if (name === '') continue;
    out.push({
      name,
      description: oneLine(tool.description),
      params: isRecord(tool.params) ? tool.params : {},
    });
  }
  return out;
}

/** One-line inventory entry: `name(params) — description`. */
export function renderToolInventory(tool: KnowledgeToolSpec): string {
  const params = Object.keys(tool.params);
  const signature = tool.name + '(' + (params.length > 0 ? params.join(',') : '') + ')';
  return cropCodePoints(tool.description === '' ? signature : signature + ' — ' + tool.description, 200);
}
