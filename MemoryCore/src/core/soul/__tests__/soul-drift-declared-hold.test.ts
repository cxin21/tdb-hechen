/**
 * A1（2026-11-20 复核）回归：声明层（boundary/values/narrative）判成 freeze 时只记账、不冻结。
 *
 * 生产实测（A1 攻击 1/2）：boundary 4/4、narrative 5/5、values 17/18 被 embedding 漂移判 frozen，
 * 卡面却仍按 source:declared 注入 boundary，values 则直接从卡上消失。
 * 收敛口径落成纯函数 isDeclaredLayerHold，本文件锁住它的真值表，避免以后被「顺手」改成恒 false。
 */
import { describe, expect, it } from "vitest";

import { DECLARED_LAYERS, isDeclaredLayerHold } from "../drift.js";
import type { SoulLayer } from "../types.js";

describe("声明层漂移 hold（A1）", () => {
  it("boundary/values/narrative + freeze + 真迁移 → hold（只记账不冻结）", () => {
    for (const layer of ["boundary", "values", "narrative"] as SoulLayer[]) {
      expect(DECLARED_LAYERS.has(layer)).toBe(true);
      expect(isDeclaredLayerHold(layer, "freeze", true)).toBe(true);
    }
  });

  it("挣来的层（identity/self/voice/relationship/human）freeze 照常冻结", () => {
    for (const layer of ["identity", "self", "voice", "relationship", "human"] as SoulLayer[]) {
      expect(DECLARED_LAYERS.has(layer)).toBe(false);
      expect(isDeclaredLayerHold(layer, "freeze", true)).toBe(false);
    }
  });

  it("只有 freeze 才 hold：degrade/ok 仍走常规降级或不动", () => {
    expect(isDeclaredLayerHold("boundary", "degrade", true)).toBe(false);
    expect(isDeclaredLayerHold("values", "ok", true)).toBe(false);
  });

  it("词面分只观测（act=false）时任何层都不迁移，也不记 hold", () => {
    expect(isDeclaredLayerHold("boundary", "freeze", false)).toBe(false);
    expect(isDeclaredLayerHold("identity", "freeze", false)).toBe(false);
  });

  it("hold 与 track 无关：boundary/values/narrative 都属 judgment 轨，但判定只看层名", () => {
    for (const layer of DECLARED_LAYERS) {
      expect(isDeclaredLayerHold(layer, "freeze", true)).toBe(true);
    }
  });
});
