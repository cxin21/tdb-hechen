/**
 * 路由表定义
 *
 * 三个壳并存，按「新 → 旧」的顺序排：
 *   /        神经元记忆前端（src/pages/NeuronPage.tsx，参考仓 neural-creator-dashboard 的 fork）；
 *   /starmap 单页星图：常驻画布，/starmap/memory /starmap/soul … 是六座星门，
 *            都在 StarmapLayout 里以抽屉形式展开（同一条 hash 路由，刷新/分享不丢）；
 *   /legacy  旧版 ConsoleLayout 与九个页面：新壳成熟前，
 *            任何被重画漏掉的操作都还能在旧界面里做完，数据与鉴权链完全共用。
 *
 * 星图从 / 退到 /starmap 是为了可回退：神经元壳出问题时，把下面 '/' 段的
 * element 换回 StarmapProvider + StarmapLayout 即可复原，不必回滚提交。
 */
import { createHashRouter, type RouteObject } from 'react-router-dom';
import { ConsoleLayout } from '@/layouts/ConsoleLayout';
import { LegacyHashRedirect } from '@/layouts/LegacyHashRedirect';
import StarmapLayout from '@/starmap/StarmapLayout';
import { NeuronPage } from '@/pages/NeuronPage';
import { StarmapProvider } from '@/starmap/state/StarmapProvider';
import MemoryStation from '@/starmap/stations/MemoryStation';
import SoulStation from '@/starmap/stations/SoulStation';
import WikiStation from '@/starmap/stations/WikiStation';
import CodeStation from '@/starmap/stations/CodeStation';
import SkillsStation from '@/starmap/stations/SkillsStation';
import TeamStation from '@/starmap/stations/TeamStation';
import SettingsStation from '@/starmap/stations/SettingsStation';

import { WikiPage } from '@/pages/WikiPage';
import { CodePage } from '@/pages/CodePage';
import { SkillsPage } from '@/pages/SkillsPage';
import { ChatMemoryPage } from '@/pages/ChatMemoryPage';
import { SoulPage } from '@/pages/SoulPage';
import { MembersPage } from '@/pages/MembersPage';
import { AgentsPage } from '@/pages/AgentsPage';
import { ApiKeysPage } from '@/pages/ApiKeysPage';
import { SettingsPage } from '@/pages/SettingsPage';

export const routes: RouteObject[] = [
  {
    /* 神经元记忆前端：只读 TDB 记忆库做可视化，不写库、不外发。 */
    path: '/',
    element: <NeuronPage />,
  },
  {
    path: '/starmap',
    element: (
      <StarmapProvider>
        <StarmapLayout />
      </StarmapProvider>
    ),
    children: [
      { index: true, element: null },
      { path: 'memory', element: <MemoryStation /> },
      { path: 'soul', element: <SoulStation /> },
      { path: 'wiki', element: <WikiStation /> },
      { path: 'code', element: <CodeStation /> },
      { path: 'skills', element: <SkillsStation /> },
      { path: 'team/members', element: <TeamStation /> },
      { path: 'team/agents', element: <TeamStation /> },
      { path: 'team/api-keys', element: <TeamStation /> },
      { path: 'settings', element: <SettingsStation /> },
      /* 这里**故意**不放 '*' 子路由：StarmapLayout 只在站台抽屉打开时才渲染
         <Outlet />（StarmapLayout.tsx:654-670），未知子路径下抽屉不存在，
         兜底元素根本没机会挂载 —— 旧链接 #/chat_memory 就永远翻译不过去。
         兜底统一交给下面的顶层 '*'（控制台子树外，不依赖任何壳的渲染）。 */
    ],
  },
  {
    path: '/legacy',
    element: <ConsoleLayout />,
    children: [
      /* 控制台首页落成「记忆」：/legacy 是没有团队时的兜底入口，记忆才是面板的主对象 */
      { index: true, element: <ChatMemoryPage /> },
      { path: 'wiki', element: <WikiPage /> },
      { path: 'code', element: <CodePage /> },
      { path: 'skills', element: <SkillsPage /> },
      { path: 'memory', element: <ChatMemoryPage /> },
      { path: 'soul', element: <SoulPage /> },
      { path: 'team/members', element: <MembersPage /> },
      { path: 'team/agents', element: <AgentsPage /> },
      { path: 'team/api-keys', element: <ApiKeysPage /> },
      { path: 'settings', element: <SettingsPage /> },
    ],
  },
  /* 顶层兜底（两个壳都没匹配上的 hash）：
     - 旧控制台的根级旧链（#/chat_memory、#/soul、#/team/members…）→ /legacy/<子页>；
     - 其余（退役页、不存在路径、/legacy/<未知>）→ 星图首页。
     放在这一层而不是星图壳的 '*' 子路由里：StarmapLayout 只在站台抽屉打开时
     渲染 <Outlet />（StarmapLayout.tsx:654-670），挂在壳内的兜底元素不会挂载。 */
  { path: '*', element: <LegacyHashRedirect /> },
];

/**
 * 使用 HashRouter — 保持与旧版 hash 路由兼容，
 * 避免刷新 404（静态部署不需要服务端 fallback 配置）。
 */
export const router = createHashRouter(routes);
