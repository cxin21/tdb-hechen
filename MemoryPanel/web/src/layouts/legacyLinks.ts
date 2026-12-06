/**
 * /legacy 控制台的路径工具 + 旧 hash 兼容映射。
 *
 * 抽成纯函数（hash / pathname 由调用方传入）是为了能在 node 环境直接单测。
 * 这里出过一次真事故：映射产出根级路径（'/soul'），控制台一挂载就把
 * /legacy/soul 翻译回星图壳的 /soul，旧控制台只剩首页可达（D1 双向可达被打断）。
 *
 * 现在两条约束：
 * 1. 映射一律产出**带 /legacy 前缀**的路径 —— 已经在控制台子树里时，映射结果
 *    与当前路径相等，跳转自然不会发生（ConsoleLayout 也不再挂兼容 effect）。
 * 2. 兼容只放在路由兜底（LegacyHashRedirect），只在控制台子树之外生效。
 */

export const LEGACY_PREFIX = '/legacy';

/** 旧 hash 末段 → 根级路径（九个子页，与 layouts/ConsoleLayout.tsx 的 PATH_TO_PAGE 对齐） */
const LEAF_TO_PATH: Record<string, string> = {
  wiki: '/wiki',
  code: '/code',
  skill: '/skills',
  skills: '/skills',
  chat_memory: '/memory',
  memory: '/memory',
  'chat-memory': '/memory',
  soul: '/soul',
  agents: '/team/agents',
  team_agents: '/team/agents',
  team: '/team/members',
  members: '/team/members',
  team_members: '/team/members',
  api_keys: '/team/api-keys',
  apikey: '/team/api-keys',
  'api-keys': '/team/api-keys',
  // 旧控制台原映射漏了设置页（旧代码里 '#/settings' 无对应分支），
  // 这里补上以凑齐九页；控制台子树内 '#/legacy/settings' 映射回自身，不会触发跳转。
  settings: '/settings',
};

/** pathname 是否已在控制台子树里（含裸 /legacy） */
export function isLegacyPath(pathname: string): boolean {
  return pathname === LEGACY_PREFIX || pathname.startsWith(LEGACY_PREFIX + '/');
}

/** 去掉 /legacy 前缀，得到九页共用的根级路径（裸 /legacy 视作首页 '/'） */
export function stripLegacyPrefix(pathname: string): string {
  if (pathname === LEGACY_PREFIX) return '/';
  return isLegacyPath(pathname) ? pathname.slice(LEGACY_PREFIX.length) : pathname;
}

/** 根级路径 → 控制台路径（已带前缀的原样返回，可重复调用） */
export function toLegacyPath(rootPath: string): string {
  if (isLegacyPath(rootPath)) return rootPath;
  return LEGACY_PREFIX + (rootPath.startsWith('/') ? rootPath : '/' + rootPath);
}

/** 取 hash 末段：'#/chat_memory' → 'chat_memory'，空 hash → null */
function hashLeaf(hash: string): string | null {
  const leaf = hash.replace(/^#\/?/, '').split('/').filter(Boolean).pop();
  return leaf ?? null;
}

/**
 * 旧 hash → 控制台子页路径：只认九个子页，其余（含已退役的工作台 /
 * 接入指引 / llm-provider 与未知 hash）返回 null。
 *
 * 退役页旧链此前会落到原控制台首页（HOME_PATH='/wiki'），但那条分支在真实
 * 路由下**从未可达**：'#/workbench' 这种根级 hash 命中 routes/index.tsx 的
 * 顶层兜底（渲染 <Navigate>），根本不会挂 ConsoleLayout；控制台内部导航只用
 * 九个 PATH_TO_PATH。故不再保留退役页落点，交回星图首页处理。
 */
export function legacyHashToConsolePath(hash: string): string | null {
  const leaf = hashLeaf(hash);
  if (!leaf) return null;
  const rootPath = LEAF_TO_PATH[leaf];
  return rootPath ? toLegacyPath(rootPath) : null;
}
