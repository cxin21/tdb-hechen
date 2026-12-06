import { Navigate } from 'react-router-dom';
import { legacyHashToConsolePath } from './legacyLinks';

/**
 * 顶层路由兜底：没匹配上任何路由的 hash 分两种去处 ——
 * 1. 旧控制台的根级链接（#/chat_memory / #/skills / #/team/members …）：
 *    翻译成 /legacy/<子页>，别让外部收藏与文档里的老链失效；
 * 2. 其余（含退役页与不存在的路径）：回星图首页。
 *
 * 这份兼容原先塞在 ConsoleLayout 的挂载 effect 里，但它映射产出的是根级路径，
 * 于是 /legacy/soul 一进控制台就被翻译回 /soul（旧控制台只剩首页可达）。
 * 挪到路由兜底后，控制台子树内的任何路径都不会再被这条兼容碰到。
 */
export function LegacyHashRedirect() {
  const target = legacyHashToConsolePath(window.location.hash);
  return <Navigate to={target ?? '/'} replace />;
}