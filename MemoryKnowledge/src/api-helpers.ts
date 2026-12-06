/**
 * API helpers — IdFields extraction, envelope wrapping, Row→Detail serialization.
 *
 * Shared by all Hono route modules to keep the HTTP layer thin.
 */

import type { CodeGraphRow, WikiRow } from "./store/index.js";

// ───────────────────────── IdFields ─────────────────────────

/** HTTP header carrying the tenant identity (service_id). */
export const SERVICE_ID_HEADER = "x-tdai-service-id";

/**
 * Whitelist for id segments that get concatenated into filesystem paths
 * (`data/{service_id}/{team_id}/{resource_id}/`). Even with auth disabled
 * (001 Q2), this MUST be enforced to prevent path traversal (001 R5):
 * only `A-Za-z0-9_-`, non-empty, bounded length.
 */
const ID_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const ID_SEGMENT_MAX = 200;

/** True if `id` is a safe path segment (whitelist + bounded). */
export function isValidIdSegment(id: unknown): id is string {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= ID_SEGMENT_MAX &&
    ID_SEGMENT_PATTERN.test(id)
  );
}

/**
 * Validate the `service_id` tenant identity taken from the `x-tdai-service-id`
 * header. Returns the value or null when missing/malformed (route → 400).
 * service_id 自报（内网信任，001 Q2/Q7），统一走 header（= 内核 x-tdai-service-id）。
 */
export function extractServiceId(headerValue: string | undefined | null): string | null {
  return isValidIdSegment(headerValue) ? headerValue : null;
}

export interface IdFields {
  service_id: string;
  team_id: string;
  user_id?: string;
  agent_id?: string;
  task_id?: string;
}

/**
 * Extract IdFields: `service_id` from the `x-tdai-service-id` header,
 * `team_id` from the request body. Both required AND valid path segments (R5);
 * the rest are optional body fields.
 * @returns IdFields or null (when service_id/team_id missing or malformed).
 */
export function extractIdFields(
  serviceIdHeader: string | undefined | null,
  body: Record<string, unknown>,
): IdFields | null {
  const serviceId = extractServiceId(serviceIdHeader);
  if (serviceId === null) return null;
  const teamId = body.team_id;
  if (!isValidIdSegment(teamId)) return null;
  const fields: IdFields = { service_id: serviceId, team_id: teamId };
  if (typeof body.user_id === "string" && body.user_id) fields.user_id = body.user_id;
  if (typeof body.agent_id === "string" && body.agent_id) fields.agent_id = body.agent_id;
  if (typeof body.task_id === "string" && body.task_id) fields.task_id = body.task_id;
  return fields;
}

// ───────────────────────── ApiResponseEnvelope ─────────────────────────

export interface ApiResponseEnvelope<T = unknown> {
  code: number;
  message: string;
  request_id?: string;
  data: T | null;
}

export function wrapOk<T>(data: T, requestId?: string): ApiResponseEnvelope<T> {
  return { code: 0, message: "ok", ...(requestId ? { request_id: requestId } : {}), data };
}

export function wrapError(code: number, message: string, requestId?: string): ApiResponseEnvelope<null> {
  return { code, message, ...(requestId ? { request_id: requestId } : {}), data: null };
}

// ───────────────────────── Version ─────────────────────────

export function toExternalVersion(v: number): string {
  return String(v);
}

// ───────────────────────── WikiDetail ─────────────────────────

export interface WikiDetail {
  wiki_id: string;
  team_id: string;
  name: string;
  source_type: string | null;
  source_url: string | null;
  branch: string | null;
  path_include: string | null;
  path_exclude: string | null;
  service_url: string | null;
  summary: string | null;
  status: string;
  internal_status: string | null;
  sync_error: string | null;
  version: string;
  owner_user_id: string | null;
  page_count: number | null;
  last_sync_at: string | null;
  /** 源启用开关（暂停后 auto-sync 跳过该源）。 */
  enabled: boolean;
  /** 源信息变更标记（url/branch 编辑置位，重建成功清除）。 */
  stale: boolean;
  created_at: string;
  updated_at: string;
}

/** Pull the first token out of a possibly-comma-separated proxy header. */
function firstHeaderValue(raw: string | null | undefined): string | undefined {
  const v = raw?.split(",")[0]?.trim();
  return v ? v : undefined;
}

/** RFC 7239 `Forwarded: for=1.2.3.4;proto=https;host=kb.example.com` (first hop). */
function parseForwarded(raw: string | null | undefined): { proto?: string; host?: string } {
  const first = raw?.split(",")[0];
  if (!first) return {};
  const out: { proto?: string; host?: string } = {};
  for (const pair of first.split(";")) {
    const idx = pair.indexOf("=");
    if (idx < 0) continue;
    const key = pair.slice(0, idx).trim().toLowerCase();
    const value = pair.slice(idx + 1).trim().replace(/^"|"$/gu, "");
    if (!value) continue;
    if (key === "proto" && !out.proto) out.proto = value;
    if (key === "host" && !out.host) out.host = value;
  }
  return out;
}

/**
 * 调用方**用来访问本服务的那个基地址**（含 API 前缀），例如 `http://10.2.3.4:8421/v3`。
 *
 * 这是 service_url 的唯一正确来源：
 * - 显式声明优先 —— config.publicBaseUrl（`KNOWLEDGE_PUBLIC_BASE_URL`，已是完整基地址，含前缀；不含则补）。
 *   只有部署在「调用方看不到的入口」后面（例如反代重写了 host）才需要声明它。
 * - 否则按**本次请求**推：`Forwarded` → `X-Forwarded-Proto/Host` → 请求自身的
 *   `Host`。请求自身的 Host 就是调用方实际拨的那个地址，本机调用得到的就是本机
 *   地址 —— 所以不必写死回环，也不会把回环写进库再被远端调用方继承。
 *
 * 返回值末尾不带斜杠，且必定以 apiPrefix 结尾。
 */
export function requestBaseUrl(
  c: { req: { url: string; header(name: string): string | undefined } },
  opts: { apiPrefix: string; declaredBaseUrl?: string },
): string | undefined {
  const prefix = normalizePrefix(opts.apiPrefix);

  const declared = opts.declaredBaseUrl?.trim();
  if (declared) return withPrefix(stripTrailingSlashes(declared), prefix);

  let origin: string | undefined;
  const forwarded = parseForwarded(c.req.header("forwarded"));
  const fwdProto = firstHeaderValue(c.req.header("x-forwarded-proto")) ?? forwarded.proto;
  const fwdHost = firstHeaderValue(c.req.header("x-forwarded-host")) ?? forwarded.host;
  if (fwdHost) {
    origin = `${fwdProto ?? "http"}://${fwdHost}`;
  } else {
    try {
      const self = new URL(c.req.url);
      origin = `${fwdProto ?? self.protocol.replace(/:$/u, "")}://${self.host}`;
    } catch {
      origin = undefined;
    }
  }
  if (!origin || origin === "null") return undefined;
  return `${stripTrailingSlashes(origin)}${prefix}`;
}

function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/u, "");
}

function normalizePrefix(apiPrefix: string): string {
  const trimmed = stripTrailingSlashes(apiPrefix.trim());
  if (!trimmed) return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function withPrefix(base: string, prefix: string): string {
  if (!prefix || base.endsWith(prefix)) return base;
  return `${base}${prefix}`;
}

/**
 * `service_url` 是「取数地址」，不是资源的属性：请求方（Panel / DSH 插件）从哪个
 * 基地址访问到本服务，它就该拿这个基地址去调 `/tools/list` | `/tools/call`。
 * 库里的那一列只是兜底 —— 部署搬家以后，库里留着的往往是上一台机器的回环地址。
 * 所以对外读时用**本次请求的基地址**盖掉它；基地址为空就原样返回库值。
 */
function resolveServiceUrl(
  rowServiceUrl: string | null | undefined,
  ksServiceBaseUrl?: string,
): string | null {
  const base = ksServiceBaseUrl?.trim();
  if (!base) return rowServiceUrl ?? null;
  return base.replace(/\/+$/u, "");
}

export function toWikiDetail(row: WikiRow, ksServiceBaseUrl?: string): WikiDetail {
  return {
    wiki_id: row.wiki_id,
    team_id: row.team_id,
    name: row.name,
    source_type: row.source_type ?? null,
    source_url: row.source_url ?? null,
    branch: row.branch ?? null,
    path_include: row.path_include ?? null,
    path_exclude: row.path_exclude ?? null,
    service_url: resolveServiceUrl(row.service_url, ksServiceBaseUrl),
    summary: row.summary ?? null,
    status: row.status,
    internal_status: row.internal_status,
    sync_error: row.sync_error,
    version: toExternalVersion(row.version),
    owner_user_id: row.owner_user_id,
    page_count: row.page_count ?? null,
    last_sync_at: row.last_sync_at,
    enabled: row.enabled,
    stale: row.stale,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ───────────────────────── CodeGraphDetail ─────────────────────────

export interface CodeGraphStats {
  files: number;
  nodes: number;
  edges: number;
}

export interface CodeGraphDetail {
  code_graph_id: string;
  team_id: string;
  repo_name: string;
  repo_url: string;
  branch: string;
  commit_hash: string | null;
  service_url: string | null;
  summary: string | null;
  status: string;
  sync_error: string | null;
  version: string;
  owner_user_id: string | null;
  stats: CodeGraphStats | null;
  last_sync_at: string | null;
  created_at: string;
  updated_at: string;
}

export function toCodeGraphDetail(row: CodeGraphRow, ksServiceBaseUrl?: string): CodeGraphDetail {
  let stats: CodeGraphStats | null = null;
  if (row.stats_json) {
    try {
      stats = JSON.parse(row.stats_json) as CodeGraphStats;
    } catch {
      // malformed json — treat as null
    }
  }
  return {
    code_graph_id: row.code_graph_id,
    team_id: row.team_id,
    repo_name: row.repo_name,
    repo_url: row.repo_url,
    branch: row.branch,
    commit_hash: row.commit_hash,
    service_url: resolveServiceUrl(row.service_url, ksServiceBaseUrl),
    summary: row.summary ?? null,
    status: row.status,
    sync_error: row.sync_error,
    version: toExternalVersion(row.version),
    owner_user_id: row.owner_user_id,
    stats,
    last_sync_at: row.last_sync_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ───────────────────────── BatchDeleteResult ─────────────────────────

export interface BatchDeleteResult {
  deleted_ids: string[];
  failed: Array<{ id: string; reason: string }>;
}
