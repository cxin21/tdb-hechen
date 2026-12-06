/* ============================================================
 * stage.ts — 舞台三态判定（设计 §2.3 / R33 S3a）
 *
 * D3 玻璃契约：只有 stage-star（右栏详情卡浮在已压暗画布上）允许 backdrop-filter，
 * stage-hub / stage-cloud 一律实底。三态全部派生自既有 URL 与选中态，**不新增 state**。
 *
 * 判定优先级（captain 裁决，勿按直觉改回）：
 *   inCloud=true            → stage-star   进云态，右栏详情卡出现、画布压暗，玻璃唯一允许舞台
 *   focusKey 或 selected 有值 → stage-cloud  已选中云/星但未进云（中间态，零玻璃）
 *   两者皆无                 → stage-hub    总览态（全屏星场 + 无详情卡，零玻璃）
 * ============================================================ */

export type StageName = 'stage-hub' | 'stage-cloud' | 'stage-star';

export interface StageInput {
  /** StarmapLayout.tsx 里已算好的进云态：teamId && activeAgentId && cloudKey && entered==='1' */
  inCloud: boolean;
  /** URL 上的 focus= 是否命中四朵云之一 */
  focusKey: string | null;
  /** 画布上是否已选中一颗星（sm.selected 非空） */
  selected: boolean;
}

export function stageOf({ inCloud, focusKey, selected }: StageInput): StageName {
  if (inCloud) return 'stage-star';
  if (focusKey || selected) return 'stage-cloud';
  return 'stage-hub';
}
