/**
 * SceneExtractor: LLM-driven memory extraction into scene blocks.
 *
 * Replaces the keyword-based SceneManager.processNewMemories() with an
 * LLM agent that autonomously reads/writes scene block files using tools.
 *
 * Security: The LLM is sandboxed — workspaceDir is set to scene_blocks/
 * so it can ONLY operate on .md scene files. System files (checkpoint,
 * scene_index, persona.md) are physically invisible to the LLM.
 *
 * Flow:
 *   1. Backup + load scene index + build summaries
 *   2. Assemble extraction prompt with memories + scene context
 *   3. Run via the injected LLMRunner (tools enabled, sandboxed to scene_blocks/)
 *   4. Cleanup: remove soft-deletes, sync index, update navigation
 *   5. Parse LLM text output for out-of-band persona update signals
 */

import { join } from "node:path";
import { requireLlmRunner } from "../llm-runner-guard.js";
import { CheckpointManager } from "../../utils/checkpoint.js";
import { BackupManager } from "../../utils/backup.js";
import { readSceneIndex, syncSceneIndex } from "../scene/scene-index.js";
import type { SceneIndexEntry } from "../scene/scene-index.js";
import { parseSceneBlock } from "../scene/scene-format.js";
import { generateSceneNavigation, stripSceneNavigation } from "../scene/scene-navigation.js";
import { normalizeSceneFilenames } from "./filename-normalizer.js";
import { SceneGovernor } from "./scene-governor.js";
import { applyStructuredFormDetailed } from "./scene-structured.js";
import { appendSceneCompaction } from "./scene-compaction-ledger.js";
import { appendTagSnapshot, readLatestKeywordsByBlock } from "./scene-tag-ledger.js";
import type { MemoryPromptMode, SceneGovernanceConfig } from "../../config.js";
import { buildSceneExtractionPrompt } from "../prompts/scene-extraction.js";
import { report } from "../report/reporter.js";
import { reportL2LatencyMetrics } from "../report/metric-tracking-l2-latency.js";
import type { LLMRunner, Logger, TraceContext } from "../types.js";
import { buildTraceParams } from "../types.js";
import type { StorageAdapter } from "../storage/adapter.js";
import { StoragePaths } from "../storage/types.js";
import type { ResolvedMemoryPrompt } from "../memory-prompt/types.js";
import { composeMemorySystemPrompt } from "../memory-prompt/composer.js";

const TAG = "[memory-tdai] [extractor]";

type ExtractorLogger = Logger;

export interface ExtractionResult {
  memoriesProcessed: number;
  success: boolean;
  error?: string;
  /**
   * True only when both pre and post scene indexes are empty（首轮空跑：目录无
   * 任何场景且本批也未产出）。R4 UR-10 修订（对抗性审查）：「输入非空但零文件
   * 变更」不再计入——L2 是 L1 的派生视图，L1 记录不会因 checkpoint 推进而丢失，
   * 模型判定"无可整合内容"时以 noOpIntegrated 上报并放行 checkpoint，避免毒批
   * 无限重试烧真金 LLM 调用。
   */
  emptyExtraction?: boolean;
  /**
   * R4 UR-10：输入非空但本次零文件变更（created/updated/deleted 全 0）。
   * 仅观测用途（告警/指标上报），不影响 checkpoint 推进。
   */
  noOpIntegrated?: boolean;
  /**
   * P4a-P2（层级边，对抗性审查修正）：本次提取实际产生正文变更的场景文件名
   * （created + content-updated，仅 META 变化不算）。权威变更集——pipeline 侧
   * changedProfiles 在 sqlite（无 pullProfiles）下基线恒空，每轮过度上报全部块，
   * 不能作为建边依据。
   */
  changedSceneFiles?: string[];
}

export interface SceneExtractorOptions {
  dataDir: string;
  model?: string;
  maxScenes?: number;
  /** Prompt family for L2 scene extraction (default: chat). */
  promptMode?: MemoryPromptMode;
  /** Resolved custom strategy. Undefined preserves the current system prompt exactly. */
  memoryPrompt?: ResolvedMemoryPrompt;
  sceneBackupCount?: number;
  timeoutMs?: number;
  logger?: ExtractorLogger;
  /** Plugin instance ID for metric reporting (optional) */
  instanceId?: string;
  /**
   * Host-injected LLM runner (required — see `requireLlmRunner`).
   * Must be configured with `enableTools: true`.
   */
  llmRunner?: LLMRunner;
  /** StorageAdapter for file operations (COS/local). Falls back to fs when absent. */
  storage?: StorageAdapter;
  /** langfuse 上报身份四元组（team/user/agent/session）。传下来会填充 trace 顶级字段。 */
  traceContext?: TraceContext;
  /**
   * 场景块治理配置（DS-SCENE-GOV-001）。来自 config 解析链（恒解析非 optional），
   * 门控用 `.enabled`（缺省 false = 生产行为零变化）。
   */
  sceneGovernance?: SceneGovernanceConfig;
  /**
   * 逐调用深度思考开关（R4 2026-10-06）：透传 runner.run →
   * providerOptions.openaiCompatible.reasoningEffort（llm-runner 既有通道）。
   * "none"=关深度思考；缺省 undefined=不带字段、保持端点默认。
   * config-first：由 cfg.persona.reasoningEffort 注入，A/B 实证后再落产线值。
   */
  reasoningEffort?: string;
  /**
   * B3 结构化形态（persona.l2Form）。enabled/structured=true 时：
   * prompt 追加三段形态要求，抽取完成后把场景块改写成
   * 摘要 / 主张(heat) / 事件流(append-only) 并压到 maxBlockBytes 以内。
   * 缺省 undefined/false ⇒ 全链路逐位等于今天。
   */
  l2Form?: { structured?: boolean; maxBlockBytes?: number };
}

/**
 * Parse LLM text output for a persona update request signal.
 *
 * Supports multiple formats for robustness:
 * - Block: [PERSONA_UPDATE_REQUEST]reason: xxx[/PERSONA_UPDATE_REQUEST]
 * - Inline: PERSONA_UPDATE_REQUEST: xxx
 */
export function parsePersonaUpdateSignal(text: string): { reason: string } | null {
  // Block format: [PERSONA_UPDATE_REQUEST]...[/PERSONA_UPDATE_REQUEST]
  const blockMatch = text.match(
    /\[PERSONA_UPDATE_REQUEST\]\s*(?:reason:\s*)?(.+?)\s*\[\/PERSONA_UPDATE_REQUEST\]/s,
  );
  if (blockMatch) return { reason: blockMatch[1]!.trim() };

  // Inline format: PERSONA_UPDATE_REQUEST: reason text
  const inlineMatch = text.match(
    /PERSONA_UPDATE_REQUEST:\s*(.+?)(?:\n|$)/,
  );
  if (inlineMatch) return { reason: inlineMatch[1]!.trim() };

  return null;
}

export class SceneExtractor {
  private dataDir: string;
  private runner: LLMRunner;
  private maxScenes: number;
  private sceneBackupCount: number;
  private promptMode: MemoryPromptMode;
  private memoryPrompt: ResolvedMemoryPrompt | undefined;
  private timeoutMs: number;
  private logger: ExtractorLogger | undefined;
  private instanceId: string | undefined;
  private storage: StorageAdapter | undefined;
  private traceContext: TraceContext | undefined;
  private sceneGovernance: SceneGovernanceConfig | undefined;
  private reasoningEffort: string | undefined;
  private l2Form: { structured?: boolean; maxBlockBytes?: number } | undefined;

  constructor(opts: SceneExtractorOptions) {
    this.dataDir = opts.dataDir;
    this.maxScenes = opts.maxScenes ?? 15;
    this.promptMode = opts.promptMode ?? "chat";
    this.memoryPrompt = opts.memoryPrompt;
    this.sceneBackupCount = opts.sceneBackupCount ?? 10;
    this.timeoutMs = opts.timeoutMs ?? 300_000; // 5 min — LLM may do multiple tool calls
    this.logger = opts.logger;
    this.instanceId = opts.instanceId;
    this.storage = opts.storage;
    this.traceContext = opts.traceContext;
    this.sceneGovernance = opts.sceneGovernance;
    this.reasoningEffort = opts.reasoningEffort;
    this.l2Form = opts.l2Form;

    this.runner = requireLlmRunner(opts.llmRunner, "scene-extraction");

    this.logger?.debug?.(`${TAG} Created: dataDir=${opts.dataDir}, model=${opts.model ?? "(default)"}, promptMode=${this.promptMode}, maxScenes=${this.maxScenes}, timeout=${this.timeoutMs}ms`);
  }

  /**
   * Extract a batch of memories into scene blocks using the LLM agent.
   *
   * @param memories - Array of raw memory records from the API
   * @returns Extraction result with count and success flag
   */
  async extract(memories: Array<{ content: string; created_at: string; id?: string }>): Promise<ExtractionResult> {
    const extractStartMs = Date.now();
    this.logger?.info(`${TAG} extract() start: ${memories.length} memories`);

    if (memories.length === 0) {
      this.logger?.debug?.(`${TAG} extract() skipped: no memories`);
      return { memoriesProcessed: 0, success: true };
    }

    const sceneBlocksDir = this.storage ? StoragePaths.sceneBlocksDir : await (async () => { const path = await import("node:path"); return path.default.join(this.dataDir, "scene_blocks"); })();
    const metadataDir = this.storage ? StoragePaths.metadataDir : await (async () => { const path = await import("node:path"); return path.default.join(this.dataDir, ".metadata"); })();

    // Ensure directories exist
    if (this.storage) {
      await this.storage.mkdir(StoragePaths.sceneBlocksDir);
      await this.storage.mkdir(StoragePaths.metadataDir);
    } else {
      const fs = await import("node:fs/promises");
      await fs.default.mkdir(sceneBlocksDir, { recursive: true });
      await fs.default.mkdir(metadataDir, { recursive: true });
    }

    // Phase 1: Backup
    const backupStartMs = Date.now();
    const cpManager = new CheckpointManager(this.dataDir, this.logger, this.storage);
    const cp = await cpManager.read();
    // BackupManager is only meaningful for local-fs deployments. In service
    // mode (StorageAdapter / COS) snapshot/restore is the storage backend's
    // responsibility, so `bm` stays undefined and the catch-block restore
    // below short-circuits to a no-op.
    let bm: BackupManager | undefined;
    if (!this.storage) {
      const path = await import("node:path");
      bm = new BackupManager(path.default.join(this.dataDir, ".backup"));
      await bm.backupDirectory(sceneBlocksDir, "scene_blocks", `offset${cp.total_processed}`, this.sceneBackupCount);
    }
    this.logger?.debug?.(`${TAG} extract() backup phase: ${Date.now() - backupStartMs}ms`);

    // Phase 2: Load scene index
    const indexStartMs = Date.now();
    const index = await readSceneIndex(this.dataDir, this.storage);
    this.logger?.debug?.(`${TAG} extract() scene index loaded: ${index.length} entries (${Date.now() - indexStartMs}ms)`);

    // Build scene summaries for the prompt (relative filenames only)
    const { summaries: sceneSummaries, filenames: existingSceneFiles } =
      this.buildSceneSummaries(index);

    // Build scene count warning (tiered system)
    let sceneCountWarning: string | undefined;
    const sceneCount = index.length;
    if (sceneCount >= this.maxScenes) {
      sceneCountWarning = `当前场景数量为 **${sceneCount} 个**，已达到或超过 ${this.maxScenes} 个上限！\n**你必须先执行 MERGE 操作**，将最相似的 2-4 个场景合并为 1 个，然后再处理新记忆。\n参考合并对象：热度最低或主题高度重叠的场景。`;
      this.logger?.warn(`${TAG} extract() scene count at limit: ${sceneCount}/${this.maxScenes}`);
    } else if (sceneCount === this.maxScenes - 1) {
      sceneCountWarning = `当前场景数量为 **${sceneCount} 个**，距离上限只差 1 个！\n本次处理**只能 UPDATE 现有场景，不能 CREATE 新场景**。`;
      this.logger?.warn(`${TAG} extract() scene count near limit (CREATE blocked): ${sceneCount}/${this.maxScenes}`);
    } else if (sceneCount >= this.maxScenes - 3) {
      sceneCountWarning = `当前场景数量为 **${sceneCount} 个**，建议优先考虑 UPDATE 或主动 MERGE 相似场景。`;
      this.logger?.debug?.(`${TAG} extract() scene count approaching limit: ${sceneCount}/${this.maxScenes}`);
    }

    // Snapshot scene index + content before LLM — used later to diff created/updated/deleted
    const preExtractIndex = new Map(index.map((e) => [e.filename, e.summary]));
    // Also snapshot scene content so we can detect content-only changes vs metadata-only changes
    const preExtractContent = new Map<string, string>();
    for (const e of index) {
      try {
        let raw: string | null;
        if (this.storage) {
          raw = await this.storage.readFile(`${StoragePaths.sceneBlocksDir}${e.filename}`);
        } else {
          const fs = await import("node:fs/promises");
          const path = await import("node:path");
          raw = await fs.default.readFile(path.default.join(this.dataDir, "scene_blocks", e.filename), "utf-8");
        }
        if (!raw) continue;
        const block = parseSceneBlock(raw, e.filename);
        preExtractContent.set(e.filename, block.content);
      } catch { /* non-fatal */ }
    }

    // Phase 3: Build prompt
    const promptStartMs = Date.now();
    const memoriesJson = JSON.stringify(
      memories.map((m) => ({
        content: m.content,
        created_at: m.created_at,
        id: m.id ?? "",
      })),
      null,
      2,
    );

    const currentTimestamp = formatTimestamp(new Date());

    const { systemPrompt: baseSystemPrompt, userPrompt } = buildSceneExtractionPrompt({
      memoriesJson,
      sceneSummaries: sceneSummaries || "(无已有场景)",
      currentTimestamp,
      sceneCountWarning,
      existingSceneFiles,
      maxScenes: this.maxScenes,
      promptMode: this.promptMode,
      ...(this.l2Form ? { structuredForm: { enabled: this.l2Form.structured === true, maxBlockBytes: this.l2Form.maxBlockBytes } } : {}),
    });
    const systemPrompt = composeMemorySystemPrompt(baseSystemPrompt, this.memoryPrompt);
    this.logger?.debug?.(`${TAG} extract() prompt built: ${userPrompt.length} chars (${Date.now() - promptStartMs}ms)`);

    // Phase 4: Run LLM agent (sandboxed to scene_blocks/)
    let llmOutput = "";
    let llmDurationMs = 0;
    // #46（取证层）：runnerStartMs 提升至 try 外——失败路径也能量得 runner 耗时（原仅成功路径可测）。
    const runnerStartMs = Date.now();
    try {
      this.logger?.debug?.(`${TAG} extract() starting LLM runner (timeout=${this.timeoutMs}ms, maxTokens=model default)...`);
      // langfuse trace 语义：L2 场景抽取有独立 name / 顶级 user/session 列 / 可筛选 tags。
      const traceParams = buildTraceParams("memory.scene-extract", this.traceContext);
      llmOutput = await this.runner.run({
        systemPrompt,
        prompt: userPrompt,
        taskId: `scene-extract-${Date.now()}`,
        timeoutMs: this.timeoutMs,
        // maxTokens omitted → core uses the resolved model's maxTokens from catalog
        workspaceDir: sceneBlocksDir,
        // Service mode: LLM tools read/write via StorageAdapter (COS) instead of local FS
        storage: this.storage,
        storagePrefix: this.storage ? StoragePaths.sceneBlocksDir : undefined,
        // R4：逐调用思考开关——未配置时不带字段，保持端点默认
        ...(this.reasoningEffort ? { reasoningEffort: this.reasoningEffort } : {}),
        ...traceParams,
      }) ?? "";
      llmDurationMs = Date.now() - runnerStartMs;
      this.logger?.debug?.(`${TAG} extract() LLM runner completed: ${llmDurationMs}ms`);
      // #46（取证层）：INFO 级结构化证据行——批次大小（memories/promptChars）× 超时口径 × runner 耗时，
      // 生产可见（原 :281/:287/:305 证据全 debug 级），供超时归因（批次 vs 容量）。
      this.logger?.info?.(
        `${TAG} extract() runner evidence: outcome=ok memories=${memories.length} promptChars=${userPrompt.length} timeoutMs=${this.timeoutMs} runnerElapsedMs=${llmDurationMs}`,
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const totalMs = Date.now() - extractStartMs;
      this.logger?.error(`${TAG} extract() LLM runner failed after ${totalMs}ms: ${errMsg}`);
      // #46（取证层）：失败路径证据行——runnerStartMs 已在 try 外，runnerElapsedMs 可得；
      // 上一行既有 error 模板逐字保留（日志 grep 兼容，#46 票面依赖）。
      this.logger?.info?.(
        `${TAG} extract() runner evidence: outcome=failed memories=${memories.length} promptChars=${userPrompt.length} timeoutMs=${this.timeoutMs} runnerElapsedMs=${Date.now() - runnerStartMs}`,
      );

      // Restore scene_blocks/ from the Phase 1 backup so partial LLM writes
      // (or a wiped sandbox) don't leak into the next recall cycle.
      // Fail-soft: a restore failure must never mask the original LLM error.
      // In service mode (`this.storage` set) we never took a local backup,
      // so `bm` is undefined and we skip restore — the storage backend
      // owns its own snapshot/restore semantics.
      if (bm) {
        try {
          const result = await bm.restoreLatestDirectory("scene_blocks", sceneBlocksDir);
          if (result.restored) {
            this.logger?.warn(`${TAG} extract() restored scene_blocks/ from backup: ${result.from}`);
          } else {
            this.logger?.debug?.(`${TAG} extract() no scene_blocks backup to restore from (first run or empty)`);
          }
        } catch (restoreErr) {
          const rMsg = restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
          this.logger?.warn(`${TAG} extract() restore failed (non-fatal, original LLM error preserved): ${rMsg}`);
        }
      }

      return { memoriesProcessed: 0, success: false, error: errMsg };
    }

    // Phase 5: Subsequent processing — safe cleanup of soft-deleted files
    //
    // Security: The LLM has no `exec` tool and cannot run shell commands.
    // Instead, it "deletes" files by writing the marker `[DELETED]` to the file
    // (writing empty/whitespace-only content is rejected by core's write tool
    // parameter validation). Here we detect and remove those soft-deleted files
    // before syncing the index, so syncSceneIndex won't re-index stale entries.
    //
    // We also detect "META-only" files — files that contain only a META header
    // (e.g. [ARCHIVE] or [CONSOLIDATED] markers) but no actual scene content.
    // These are artifacts of LLM merges that didn't properly delete old files.
    const cleanupStartMs = Date.now();
    let cleanedCount = 0;
    try {
      let allFiles: string[];
      if (this.storage) {
        allFiles = await this.storage.readdirNames(StoragePaths.sceneBlocksDir, ".md");
      } else {
        const fs = await import("node:fs/promises");
        allFiles = (await fs.default.readdir(sceneBlocksDir)).filter((f: string) => f.endsWith(".md"));
      }
      for (const file of allFiles) {
        let raw: string | null;
        if (this.storage) {
          raw = await this.storage.readFile(`${StoragePaths.sceneBlocksDir}${file}`);
        } else {
          const fs = await import("node:fs/promises");
          const path = await import("node:path");
          raw = await fs.default.readFile(path.default.join(this.dataDir, "scene_blocks", file), "utf-8");
        }
        if (!raw || raw.trim().length === 0 || raw.trim() === "[DELETED]") {
          // Empty file or [DELETED] marker — soft-delete
          if (this.storage) {
            await this.storage.unlink(`${StoragePaths.sceneBlocksDir}${file}`);
          } else {
            const fs = await import("node:fs/promises");
            const path = await import("node:path");
            await fs.default.unlink(path.default.join(this.dataDir, "scene_blocks", file));
          }
          cleanedCount++;
          this.logger?.debug?.(`${TAG} extract() removed soft-deleted file: ${file}`);
        } else {
          // Check if file has only META header but no actual content
          const block = parseSceneBlock(raw, file);
          if (!block.content || block.content.trim().length === 0) {
            if (this.storage) {
              await this.storage.unlink(`${StoragePaths.sceneBlocksDir}${file}`);
            } else {
              const fs = await import("node:fs/promises");
              const path = await import("node:path");
              await fs.default.unlink(path.default.join(this.dataDir, "scene_blocks", file));
            }
            cleanedCount++;
            this.logger?.debug?.(`${TAG} extract() removed META-only file (no content): ${file}`);
          }
        }
      }
    } catch (cleanupErr) {
      // Non-fatal — log and continue to index sync
      this.logger?.warn(`${TAG} extract() soft-delete cleanup error: ${cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)}`);
    }
    this.logger?.debug?.(`${TAG} extract() soft-delete cleanup: removed ${cleanedCount} empty files (${Date.now() - cleanupStartMs}ms)`);

    // Phase 5b: Normalize filenames (defensive — LLM occasionally produces names
    // with spaces / punctuation despite the prompt forbidding them, e.g.
    // "Daily Rhythm in Shanghai.md". Such names break downstream consumers
    // that parse Markdown navigation refs with `\S+\.md` style regexes
    // (health-checker), shell tools, and URL-encoded path consumers.
    //
    // Renaming here — *before* syncSceneIndex — means scene_index.json and
    // every downstream reader (PersonaGenerator, recall, profile-sync) only
    // ever sees canonical filenames. Idempotent and safe to run repeatedly.
    const normStartMs = Date.now();
    try {
      const normResult = await normalizeSceneFilenames(sceneBlocksDir, this.logger);
      if (normResult.renamed > 0) {
        this.logger?.info(
          `${TAG} extract() filename normalization: renamed ${normResult.renamed}, skipped ${normResult.skipped} (${Date.now() - normStartMs}ms)`,
        );
      } else {
        this.logger?.debug?.(
          `${TAG} extract() filename normalization: skipped ${normResult.skipped} (${Date.now() - normStartMs}ms)`,
        );
      }
    } catch (normErr) {
      // Non-fatal — log and continue. Index sync below will simply pick up
      // whatever names are present on disk.
      this.logger?.warn(`${TAG} extract() filename normalization error: ${normErr instanceof Error ? normErr.message : String(normErr)}`);
    }

    // Phase 5c: Scene block governance (DS-SCENE-GOV-001, Task GOV-3).
    //
    // Runs after filename normalization (canonical names reach the governor)
    // and before syncSceneIndex (the index sees governed content). Gated on
    // `sceneGovernance.enabled` (default false — bit-identical no-op in
    // production). Failure-safe: governance errors are logged loud and never
    // block the extract main flow; SceneGovernor additionally keeps per-block
    // failures non-fatal (original block preserved + report.errors).
    if (this.sceneGovernance?.enabled) {
      const govStartMs = Date.now();
      try {
        const governor = new SceneGovernor({
          // LLMRunner → 治理 runner 适配：LLMRunParams 必填 taskId（追踪语义），
          // 治理侧最小三字段接口由此闭包补齐，GOV-2/GOV-1 签名零改动。
          runner: {
            run: (p) =>
              this.runner.run({
                ...p,
                taskId: `scene-govern-${Date.now()}`,
                // R5-1 修订（2026-10-12 真数据 A/B 负增益回退）：治理蒸馏不透传 reasoningEffort——
                // 12 组种子×3 臂实测：关思考臂 8/8 需治理组全超时（精确踩 distillTimeoutMs 60s），
                // 开思考对照臂 8/8 成功（avg≈39s）；产线 persona.reasoningEffort="none" 一旦透传
                // 将令治理链整批失效（fail-safe 保留原块+每轮白烧超时）。蒸馏保持端点默认。
              }),
          },
          logger: this.logger,
        });
        const govReport = await governor.govern({
          dataDir: this.dataDir,
          storage: this.storage,
          config: this.sceneGovernance,
        });
        this.logger?.info(
          `${TAG} extract() scene governance: scanned=${govReport.scanned}, distilled=${govReport.distilled.length}, hardCapped=${govReport.hardCapped.length}, skipped=${govReport.skipped.length}, errors=${govReport.errors.length} (${Date.now() - govStartMs}ms)`,
        );
      } catch (govErr) {
        // 治理异常绝不外抛阻断 extract 主流程：loud warn + 照常继续索引同步。
        this.logger?.warn(`${TAG} extract() scene governance error (non-fatal, extract continues): ${govErr instanceof Error ? govErr.message : String(govErr)}`);
      }
    }

    // Phase 5d: B3 结构化形态（persona.l2Form.structured）。
    //
    // 门控缺省关闭 ⇒ 不读也不改任何场景块（legacy 逐位不变）。开启时把每块改写成
    // 摘要 / 主张(heat) / 事件流(append-only)，并压到 maxBlockBytes 以内；
    // META 四字段保留 ⇒ scene_index（14 行索引）与 auto-recall 读路径不变。
    // 放在治理之后、syncSceneIndex 之前：索引与其他读者只看得到最终形态。
    if (this.l2Form?.structured === true) {
      const formStartMs = Date.now();
      const maxBlockBytes = this.l2Form.maxBlockBytes ?? 4096;
      const compactionLogPath = join(this.dataDir, "logs", "scene-compaction.jsonl");
      // 判据4「标签净增长」的计量对象：META keywords（无历史 ⇒ 这里补 append-only 快照）。
      const tagLogPath = join(this.dataDir, "logs", "scene-tag-ledger.jsonl");
      const latestKeywords = readLatestKeywordsByBlock(tagLogPath);
      let tagSnapshots = 0;
      let rewritten = 0;
      let formFailed = 0;
      let droppedClaims = 0;
      let droppedEvents = 0;
      try {
        let formNames: string[];
        if (this.storage) {
          formNames = await this.storage.readdirNames(StoragePaths.sceneBlocksDir, ".md");
        } else {
          const fs = await import("node:fs/promises");
          formNames = (await fs.default.readdir(sceneBlocksDir)).filter((f: string) => f.endsWith(".md"));
        }
        for (const name of formNames) {
          try {
            let raw: string | null;
            if (this.storage) {
              raw = await this.storage.readFile(`${StoragePaths.sceneBlocksDir}${name}`);
            } else {
              const fs = await import("node:fs/promises");
              const path = await import("node:path");
              raw = await fs.default.readFile(path.default.join(this.dataDir, "scene_blocks", name), "utf-8");
            }
            if (!raw || raw.trim().length === 0 || raw.trim() === "[DELETED]") continue;
            // 关键词集合变了才落快照：避免每轮刷同样的行。
            const kws = parseSceneBlock(raw, name).meta.keywords ?? [];
            const prevKws = latestKeywords.get(name) ?? [];
            const changed = kws.length !== prevKws.length || kws.some((k: string, i: number) => k !== prevKws[i]);
            if (changed) {
              appendTagSnapshot(tagLogPath, { ts: new Date().toISOString(), block: name, keywords: kws });
              latestKeywords.set(name, kws);
              tagSnapshots++;
            }
            const formed = applyStructuredFormDetailed({
              raw,
              previousRaw: preExtractContent.get(name) ?? null,
              maxBlockBytes,
            });
            // 压缩代价必须留证：贴上限静默丢曾经完全不可观测（A3 攻击点 5）。
            if (formed.droppedClaims > 0 || formed.droppedEvents > 0) {
              droppedClaims += formed.droppedClaims;
              droppedEvents += formed.droppedEvents;
              appendSceneCompaction(compactionLogPath, {
                ts: new Date().toISOString(),
                block: name,
                maxBlockBytes,
                droppedClaims: formed.droppedClaims,
                droppedEvents: formed.droppedEvents,
                droppedClaimTexts: formed.droppedClaimTexts,
                droppedEventLines: formed.droppedEventLines,
              });
              this.logger?.warn(
                `${TAG} extract() structured form dropped content in ${name}: claims=${formed.droppedClaims}, events=${formed.droppedEvents}, maxBlockBytes=${maxBlockBytes} (ledger: ${compactionLogPath})`,
              );
            }
            const next = formed.text;
            if (next === raw) continue;
            if (this.storage) {
              await this.storage.writeFile(`${StoragePaths.sceneBlocksDir}${name}`, next);
            } else {
              const fs = await import("node:fs/promises");
              const path = await import("node:path");
              await fs.default.writeFile(path.default.join(this.dataDir, "scene_blocks", name), next, "utf-8");
            }
            rewritten++;
          } catch (blockErr) {
            // 单块失败不阻断其它块：保留原块（最坏=该块仍是 legacy 形态）。
            formFailed++;
            this.logger?.warn(
              `${TAG} extract() structured form failed for ${name} (non-fatal, block kept as-is): ${blockErr instanceof Error ? blockErr.message : String(blockErr)}`,
            );
          }
        }
      } catch (formErr) {
        this.logger?.warn(
          `${TAG} extract() structured form error (non-fatal, extract continues): ${formErr instanceof Error ? formErr.message : String(formErr)}`,
        );
      }
      this.logger?.info(
        `${TAG} extract() structured form: rewritten=${rewritten}, failed=${formFailed}, droppedClaims=${droppedClaims}, droppedEvents=${droppedEvents}, tagSnapshots=${tagSnapshots}, maxBlockBytes=${maxBlockBytes} (${Date.now() - formStartMs}ms)`,
      );
    }

    // Phase 6: Sync scene index (rebuilds from remaining non-empty files)
    const syncStartMs = Date.now();
    await syncSceneIndex(this.dataDir, this.storage);
    this.logger?.debug?.(`${TAG} extract() scene index synced: ${Date.now() - syncStartMs}ms`);

    // Phase 7: Update persona.md navigation (GAP-4 fix)
    const navStartMs = Date.now();
    try {
      await this.updateSceneNavigation();
      this.logger?.debug?.(`${TAG} extract() persona.md navigation updated: ${Date.now() - navStartMs}ms`);
    } catch (navErr) {
      // Non-fatal — log and continue
      this.logger?.warn(`${TAG} extract() failed to update persona navigation: ${navErr instanceof Error ? navErr.message : String(navErr)}`);
    }

    // Phase 8: Parse LLM output for out-of-band persona update signal
    if (llmOutput) {
      const signal = parsePersonaUpdateSignal(llmOutput);
      if (signal) {
        await cpManager.setPersonaUpdateRequest(signal.reason);
        this.logger?.debug?.(`${TAG} extract() persona update requested by LLM: ${signal.reason}`);
      }
    }

    const totalMs = Date.now() - extractStartMs;
    this.logger?.info(`${TAG} extract() completed: ${memories.length} memories processed in ${totalMs}ms`);

    // ── 变更集 diff（无条件计算——P4a-P2 层级边需要权威"本次实际变更"集，
    //    不依赖 pipeline 侧基线；metrics 沿用同一份结果）──
    let resultScenes: Array<{ title: string; summary: string; content: string; status: "created" | "updated" }> = [];
    let scenesCreated = 0;
    let scenesUpdated = 0;
    let scenesDeleted = 0;
    try {
      const finalIndex = await readSceneIndex(this.dataDir, this.storage);
        const postFilenames = new Set<string>();
        for (const e of finalIndex) {
          postFilenames.add(e.filename);
          const oldSummary = preExtractIndex.get(e.filename);
          // Read scene block content from disk
          let content = "";
          try {
            let raw: string | null;
            if (this.storage) {
              raw = await this.storage.readFile(`${StoragePaths.sceneBlocksDir}${e.filename}`);
            } else {
              const fs = await import("node:fs/promises");
              const path = await import("node:path");
              raw = await fs.default.readFile(path.default.join(this.dataDir, "scene_blocks", e.filename), "utf-8");
            }
            if (raw) {
              const block = parseSceneBlock(raw, e.filename);
              content = block.content;
            }
          } catch { /* file read failure is non-fatal */ }

          if (oldSummary === undefined) {
            // New scene
            scenesCreated++;
            resultScenes.push({
              title: e.filename.replace(/\.md$/, ""),
              summary: e.summary,
              content,
              status: "created",
            });
          } else {
            // Existing scene — check if content actually changed (not just metadata)
            const oldContent = preExtractContent.get(e.filename) ?? "";
            if (content !== oldContent) {
              scenesUpdated++;
              resultScenes.push({
                title: e.filename.replace(/\.md$/, ""),
                summary: e.summary,
                content,
                status: "updated",
              });
            }
            // If only metadata (summary/heat) changed but content is the same, skip
          }
        }
        // Scenes in pre-extract but missing from post-extract = deleted
        for (const [filename] of preExtractIndex) {
          if (!postFilenames.has(filename)) {
            scenesDeleted++;
          }
        }
    } catch { /* non-fatal */ }

    // ── l2_extraction metric ──
    if (this.instanceId && this.logger) {
      report("l2_extraction", {
        inputMemoryCount: memories.length,
        resultSceneCount: resultScenes.length,
        resultScenes,
        scenesCreated,
        scenesUpdated,
        scenesDeleted,
        llmDurationMs,
        totalDurationMs: totalMs,
        success: true,
        error: null,
      });

      // ── 评测指标：L2 延迟 + 场景变化 ──
      try {
        const postSceneCount = (await readSceneIndex(this.dataDir, this.storage)).length;
        reportL2LatencyMetrics({
          instanceId: this.instanceId ?? "",
          extractionLatencyMs: totalMs,
          llmDurationMs: llmDurationMs > 0 ? llmDurationMs : null,
          sceneCountBefore: preExtractIndex.size,
          sceneCountAfter: postSceneCount,
          scenesCreated,
          scenesUpdated,
          scenesDeleted,
          hasError: false,
        });
      } catch {
        // 静默忽略
      }
    }

    // Detect empty extraction（R4 UR-10 修订，对抗性审查定案）：
    // ① emptyExtraction 维持旧语义=前后索引皆空（首轮空跑）——无任何场景可召回，
    //   阻塞 checkpoint 防空转；② 输入非空但零文件变更记 noOpIntegrated 仅观测：
    //   L1 记录不因 cursor 推进而丢失（L2 为派生视图），模型合法判定"无可整合
    //   内容"时放行 checkpoint，避免毒批每周期重复真金 LLM 调用。
    const postIndex = await readSceneIndex(this.dataDir, this.storage);
    const noFileChanges = scenesCreated === 0 && scenesUpdated === 0 && scenesDeleted === 0;
    const emptyExtraction = preExtractIndex.size === 0 && postIndex.length === 0;
    const noOpIntegrated = memories.length > 0 && noFileChanges;
    if (emptyExtraction) {
      this.logger?.warn(
        `${TAG} extract() empty extraction detected: pre=0, post=0 — checkpoint will not advance`,
      );
    } else if (noOpIntegrated) {
      this.logger?.warn(
        `${TAG} extract() no-op integrated: input=${memories.length}, created=${scenesCreated}, updated=${scenesUpdated}, deleted=${scenesDeleted} — checkpoint advances (L1 remains recallable)`,
      );
    }

    return {
      memoriesProcessed: memories.length,
      success: true,
      emptyExtraction,
      noOpIntegrated,
      changedSceneFiles: resultScenes.map((s) => `${s.title}.md`),
    };
  }

  /**
   * Build human-readable scene summaries for the prompt,
   * and collect the list of existing scene filenames (relative).
   *
   * Includes a capacity counter at the top (e.g. "当前场景总数：5 / 15")
   * so the LLM can immediately see how close it is to the limit.
   */
  private buildSceneSummaries(
    index: SceneIndexEntry[],
  ): { summaries: string; filenames: string[] } {
    // R4 UR-8：空目录也注入 0 值容量头——提示词阶段 0 依赖"顶部标注的当前
    // 场景总数"做判定，空串让冷启动批看不到任何容量语义。
    if (index.length === 0) {
      return {
        summaries: `**当前场景总数：0 / ${this.maxScenes}**\n（暂无场景文件）`,
        filenames: [],
      };
    }

    const lines: string[] = [];
    const filenames: string[] = [];

    // Inject capacity counter at the top — LLM sees this first
    lines.push(`**当前场景总数：${index.length} / ${this.maxScenes}**`);
    lines.push("");

    for (const entry of index) {
      filenames.push(entry.filename);
      lines.push(`### ${entry.filename}`);
      lines.push(`**热度**: ${entry.heat} | **更新**: ${entry.updated}`);
      lines.push(`**summary**: ${entry.summary}`);
      lines.push("");
    }
    return { summaries: lines.join("\n"), filenames };
  }

  /**
   * Update the scene navigation section at the end of persona.md.
   *
   * Reads the current scene index, generates the navigation block, then
   * strips any existing navigation from persona.md and appends the new one.
   *
   * IMPORTANT: If the persona body is empty (PersonaGenerator hasn't run yet),
   * we skip writing to avoid creating a persona.md that only contains the
   * scene navigation. PersonaGenerator.generate() will write the full
   * persona + navigation when it runs.
   */
  private async updateSceneNavigation(): Promise<void> {
    const index = await readSceneIndex(this.dataDir, this.storage);
    const nav = generateSceneNavigation(index);

    let existing = "";
    try {
      if (this.storage) {
        existing = (await this.storage.readFile(StoragePaths.persona)) ?? "";
      } else {
        const fs = await import("node:fs/promises");
        const path = await import("node:path");
        existing = await fs.default.readFile(path.default.join(this.dataDir, "persona.md"), "utf-8");
      }
    } catch {
      // No persona file yet — PersonaGenerator will create it with navigation.
      // Don't write a navigation-only file.
      this.logger?.debug?.(`${TAG} updateSceneNavigation() skipped: no persona file yet, waiting for PersonaGenerator`);
      return;
    }

    if (!existing.trim() && !nav) return;

    const stripped = stripSceneNavigation(existing).trimEnd();

    // If the persona body is empty (only navigation existed), don't overwrite
    // with a navigation-only file. Let PersonaGenerator handle full generation.
    if (!stripped) {
      this.logger?.debug?.(`${TAG} updateSceneNavigation() skipped: persona body is empty, waiting for PersonaGenerator`);
      return;
    }

    const updated = nav ? `${stripped}\n\n${nav}\n` : `${stripped}\n`;

    if (this.storage) {
      await this.storage.writeFile(StoragePaths.persona, updated);
    } else {
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      await fs.default.writeFile(path.default.join(this.dataDir, "persona.md"), updated, "utf-8");
    }
  }
}

function formatTimestamp(d: Date): string {
  return d.toISOString();
}
