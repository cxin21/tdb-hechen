// bodyShape.js 是离线生成的轮廓采样表，allowJs 关闭，这里补声明给 TS 侧使用。
// 坐标取自 public/neural/media/jellyfish.jpg 的亮度场采样：u、v ∈ [0,1]（.jelly 盒子 200×150 内归一化），
// w ∈ [0,1] 是该处原始亮度 —— 画布直接用它决定这一点的明暗，点阵自己带出水母的光影层次。
export type JellyPoint = [number, number, number];
export declare const JELLY_POINTS: JellyPoint[];
export declare const JELLY_SHAPE: [number, number];
export declare function dotScale(total: number, ideal: number): number;
