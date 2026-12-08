# ADR-0050：此刻的情绪决定先想起哪一件（情绪一致性）

- 状态：已采纳
- 日期：2026-12-08
- 关联：ADR-0033（行为事实）、ADR-0038（心境混合）、ADR-0047（显著性衰减）、ADR-0045（评测台）

## 背景

到上一轮，行为事实的排序是「话题相关度 → 显著性（强度×衰减）→ 新近 → id」。这套排序把人当成一个中立的检索器：同一批记忆，在任何心情下都按同一个顺序浮出来。

人不是这样。情绪一致性记忆（mood-congruent memory）是心理学的老结论：**低落时更容易想起当时也难受的事，愉快时更容易想起顺利的事**（Bower, *Mood and memory*, American Psychologist 1981, doi:10.1037//0003-066x.36.2.129；Bower & Gilligan, *Selectivity of learning caused by affective states*, JEP:LMC 1981, doi:10.1037//0096-3445.110.4.451）。

仓内现状（本轮 grep 取证）：`soul_episodes.valence` 一直有列（types.ts:185），行为段的选择 `selectBehaviorRows` 只读 intensity 与 at，**valence 从来没参与过排序**。也就是说：情绪记忆存在、心境也存在，两者之间没有那条线。

对标口径：Generative Agents 的检索是 recency×importance×relevance 三元组（arXiv:2304.03442），没有情绪同向项；Zep/Mem0/MemGPT 的检索同样只有相似度与时间。这条也属于空白处补位——不新造段落，只改排序权重。

## 决定

1. `behavior-evidence.ts` 新增两个常量与一个纯函数：
   - `BEHAVIOR_MOOD_CONGRUENCE_GAIN = 0.5`（同向最强时权重 ×1.5）
   - `BEHAVIOR_MOOD_MIN_ABS = 0.4`（此刻情绪绝对值不到这个门就当作没情绪，不偏置）
   - `behaviorMoodBoost(episodeValence, moodValence, gain?)` = `1 + gain × max(0, mood × ep)`；只有同向加分，异向不加也不减（不做「排斥」——把记忆扭成反着来是另一种失真）；任一输入不可解析返回 1。
2. `selectBehaviorRows` 的 opts 增 `moodValence?: number`；排序里用 `strength × boost` 作为显著性权重，**话题相关度仍是第一层**（相关度优先于情绪，否则模型会答非所问）。
3. `card-service.ts` 把已算出的 `curValence` 传进去（同一个函数里现成的变量，不新增读）。
4. 分数永不进注入面：行形状仍只有 `at / kindLabel / quote`。情绪只决定顺序，不解释自己。

## 为什么不选别的

- **单独一行「现在心情不好」**：尾巴里已经有心境行（ADR-0032/0038），再说一次是重复。
- **把情绪写进记忆行**（「你当时很难受地说……」）：那是判读，不是数据（违 A3）；而且模型自己能从句子里读到语气。
- **异向减分（排斥）**：会造出「开心时完全想不起难过的事」的失真人格，比没有偏置更糟。
- **按情绪重排全部（含话题相关）**：会让低落时的回答偏离当前问题——相关度必须是硬门。

## 判据（可机检）

- M1 同向优先：同等强度、同刻的两件事，低落时负向那条先于正向那条出现在尾巴里（评测台场景 I 用 id 字典序做反证：没有偏置时正向会先出现）。
- M2 反向对称：心情好时正向那条先出现。
- M3 关门：`|moodValence| < 0.4` 时排序与不传情绪完全一致。
- M4 只加不减：`behaviorMoodBoost` 对异向、零值、缺值都返回 1；同向最大为 `1 + gain`。
- M5 相关度优先：话题相关度高但情绪异向的事件，仍排在相关度低但同向的事件之前。
- M6 不泄分：注入行里不含任何数值分数、不含情绪标签。

## 后果

- 同一批记忆在不同心境下会以不同顺序出现——这正是「像人」的一部分，也让尾巴天然带上一点连续性：同一件事连着几轮被念到，说明它一直压着。
- 峰值得分上限 ×1.5：不会推翻显著性层（0.95 的旧事故乘 1.5 后仍按衰减算），只影响相近强度之间的先后。
- 不新增存储、不新增读：完全复用 `soul_episodes.valence` 与已算出的 `curValence`。

## 落地清单

- `MemoryCore/src/core/soul/behavior-evidence.ts`：`BEHAVIOR_MOOD_CONGRUENCE_GAIN` / `BEHAVIOR_MOOD_MIN_ABS` / `behaviorMoodBoost` / opts.moodValence
- `MemoryCore/src/core/soul/card-service.ts`：传 `moodValence: curValence`
- `MemoryCore/src/core/soul/__tests__/mood-congruence.test.ts`（7 例）
- `MemoryCore/src/core/soul/__tests__/soul-eval-harness.test.ts`：场景 I
