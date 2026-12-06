/**
 * pages/NeuronPage.tsx — 神经元前端 fork 的页面壳（S5）
 *
 * 参考仓 neural-creator-dashboard 的活动页已原样复制进 src/neuron/，
 * 这里只承担三件入口职责，不碰参考实现的结构与样式：
 *   1. 给一个 `.neural-root` 根容器 —— neural.css 里的全局规则已全部收进这个类，
 *      套在页面层就不会污染控制台壳（index.css）与星图壳的样式；
 *   2. 引入 `../neuron/neural.css`（原来由 App.jsx 自己 import，去入口化后交到这里）；
 *   3. 把 teamId / agentId / blockId 三个身份参数喂给 NeuronApp。
 *
 * 身份口径与星图壳 starmap/state/StarmapProvider.tsx:96-191 完全一致（那边是原 panel 的正确实现），
 * 区别只有一条：那边解析完会把选择写回 localStorage，这边不写 —— 写回权留在星图壳，
 * 两处都写会互相覆盖。
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAgents, useTeams } from '@/services';
import { useAuthStore } from '@/stores/auth';
import { chatMemoryApi, type ChatMemoryBlock } from '@/lib/api/chat-memory';
// App.jsx 是无类型的 JS 组件（本仓 tsconfig 是 allowJs: false，且 S5 的写域不含新增 App.d.ts），
// 所以这里用 @ts-expect-error 放过模块解析；运行时由 Vite 正常解析 .jsx，行为与星图壳一致。
// 注：若后续补了 neuron/App.d.ts，这条指令会因「未使用」而报错，届时删掉即可。
// @ts-expect-error App.jsx 无类型声明，allowJs 关闭时 TS 解析不到该模块
import NeuronApp from '../neuron/App';
import '../neuron/neural.css';

/* 与 starmap/state/StarmapProvider.tsx:43-44 同口径：那边写，这边只读，改一处必须改两处。 */
const AGENT_KEY = 'tdai-memory.starmap.agent';
const BLOCK_KEY = 'tdai-memory.starmap.block';

/**
 * 读 localStorage 只用于「上次选择的记忆」，不是身份来源：
 * 未登录时 store 里根本没有有效 team，此时读到的 id 也发不出请求（见下面的 teamId 守卫）。
 */
function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function NeuronPage() {
  /* teamId 与星图壳同源：useTeams() 的 activeTeamId 由 services/backendStore.ts:198-206 的
     ensureValidActiveTeamId 兜底（真实登录后 store 自己会给出有效 team），这里不做第二次兜底。 */
  const { activeTeamId } = useTeams();
  /* auth 三态：null=会话检测中、undefined=未登录、对象=已登录（AuthState 见 components/LoginGate.tsx:31-45）。 */
  const auth = useAuthStore((s) => s.auth);
  const userId = auth && typeof auth === 'object' ? auth.user_id : undefined;

  const [search] = useSearchParams();
  const searchKey = search.toString();

  /* URL 优先：手填 ?teamId= / ?agentId= / ?blockId= 是显式的「我要看这个」，不该被任何默认值覆盖。 */
  const { urlTeamId, explicitAgentId, urlBlockId } = useMemo(() => {
    const params = new URLSearchParams(searchKey);
    return {
      urlTeamId: params.get('teamId') || undefined,
      explicitAgentId: params.get('agentId') || readLocal(AGENT_KEY) || undefined,
      urlBlockId: params.get('blockId') || readLocal(BLOCK_KEY) || undefined,
    };
  }, [searchKey]);

  const teamId = urlTeamId ?? activeTeamId ?? undefined;
  const { agents, loading: agentsLoading } = useAgents(teamId);

  /**
   * agentId 的校正规则（与 StarmapProvider.tsx:126-131 同构，只是把「落 agents[0]」换成「落自己的 agent」）：
   * URL / localStorage 给出的 id 只有在当前 team 的 agent 列表里才照用，否则重新选。
   *
   * 为什么优先选「当前登录用户自己的 agent」而不是 agents[0]：
   * 真实库里各 agent 的固定资产并不均等 —— 例如 team-2k12lgb650 下的 default-agent-hechen 挂着有数据的私有块，
   * 而 agents[0] 常常是别人（或模板）的空 agent；直接取 agents[0] 会让页面看起来「连上了内核但没有数据」。
   * 这只是「默认看哪块记忆」的选择策略，不改变权限语义：块本身是 private 的，接口照样按登录身份做鉴权，
   * 读不到就是 403/空，前端不会也没办法绕过。
   * 列表里没有自己的 agent 时退回 agents[0]；列表为空（还没加载到或该 team 没 agent）时保留显式值、否则留空。
   */
  const agentId = useMemo(() => {
    if (!agents.length) return explicitAgentId;
    if (explicitAgentId && agents.some((a) => a.agent_id === explicitAgentId)) return explicitAgentId;
    const own = userId ? agents.find((a) => a.owner_user_id === userId) : undefined;
    const fallback = own ?? agents[0];
    return fallback ? fallback.agent_id : explicitAgentId;
  }, [agents, explicitAgentId, userId]);

  /* 只在 blockId 缺失时才解析出的「当前记忆块」，解析不到就是 undefined（= 交给 App 的示例数据兜底）。 */
  const [resolvedBlockId, setResolvedBlockId] = useState<string | undefined>(undefined);

  /* agent 列表还在路上且没有任何候选时先按兵不动：
     此时硬发一轮 agentFixed 会用错 agent（甚至是 undefined → 直接退 teamAssets），
     私有块在 team-assets 里本来就是空的，先发一次只会白烧一个请求并瞬间闪到示例数据。 */
  const waitingAgents = !!teamId && agentsLoading && !agents.length && !explicitAgentId;

  /**
   * 为什么在这里解析，而不是让 neuron/App 自己解析：
   * src/neuron/ 是从参考仓原样 fork 的上游实现，它的 data/tdb.js 在 loadNeuronData({blockId}) 没有 blockId 时
   * 直接 emit 示例数据，所以裸访问 `/` 永远只看见 sample。上游文件（App.jsx 及其 neuron/**）改动越少越好 ——
   * 改 App 等于把与上游的分歧面扩大，以后同步参考仓要手工重放。
   * 而「当前该看哪个记忆块」本来就是壳层的职责：星图壳 StarmapProvider.tsx:143-187 已经按
   * 「agent 固定资产 → 团队资产 → updated_at_ms 最新」解析过一次，这里照抄同一口径，
   * 保证从星图切过来与直接打开神经元页看到的是同一个块。
   *
   * 三条纪律（与星图壳的分工）：
   *   1. 只在 blockId 缺失时发请求；URL / localStorage 已有值时零请求，且不覆盖；
   *   2. 解析结果不写回 localStorage —— 写回权在星图壳（StarmapProvider.tsx:190），两处都写会互相打架；
   *   3. 请求失败一律吞掉并回落 undefined，绝不让整页白屏。
   *
   * 请求预算：有 teamId 时最多 2 发（agentFixed 一次 → 空才 teamAssets 一次，串行），
   * 真实内核经不起并发轰炸（连打会 504）。
   */
  useEffect(() => {
    // 已有 blockId：直接沿用，一次请求都不发
    if (urlBlockId) {
      setResolvedBlockId(undefined);
      return;
    }
    // 连 teamId 都没有：无从解析，直接交给 App 的 sample 兜底
    if (!teamId) {
      setResolvedBlockId(undefined);
      return;
    }
    // agent 列表未就绪：等它到（deps 里带着 waitingAgents，就绪后本 effect 会重跑）
    if (waitingAgents) {
      setResolvedBlockId(undefined);
      return;
    }
    // 卸载或依赖变更后不再 setState，避免陈旧结果覆盖新结果与 React 卸载告警
    let alive = true;
    const resolve = async () => {
      try {
        // 与 StarmapProvider.tsx:153-160 同口径：agent 固定资产优先，返回空数组才退回团队资产
        let items: ChatMemoryBlock[] = [];
        if (agentId) {
          items = (await chatMemoryApi.agentFixed(agentId)).items ?? [];
        }
        if (!items.length) {
          items = (await chatMemoryApi.teamAssets(teamId)).items ?? [];
        }
        if (!alive) return;
        // 与 StarmapProvider.tsx:184 同口径：按 updated_at_ms 倒序取最新的那个块
        const latest = items.slice().sort((a, b) => (b.updated_at_ms ?? 0) - (a.updated_at_ms ?? 0))[0];
        setResolvedBlockId(latest?.id);
      } catch (e) {
        // 接口失败不是致命错误：仅告警一行，回落 undefined 让 App 走 sample，页面照常可用
        console.warn(
          '[NeuronPage] 解析记忆块失败，回落示例数据：',
          e instanceof Error ? e.message : String(e),
        );
        if (alive) setResolvedBlockId(undefined);
      }
    };
    void resolve();
    return () => {
      alive = false;
    };
  }, [urlBlockId, teamId, agentId, waitingAgents]);

  const effectiveBlockId = urlBlockId ?? resolvedBlockId;

  return (
    <div className="neural-root">
      <NeuronApp teamId={teamId} agentId={agentId} blockId={effectiveBlockId} />
    </div>
  );
}

export default NeuronPage;
