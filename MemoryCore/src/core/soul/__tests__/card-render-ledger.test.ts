/**
 * 判据6 端到端证明的 Core 侧半张纸：卡渲染账本。
 * 这组用例锁三件事——只追加 / 窗口过滤 / 坏行不炸。少一条，stats 的证明面就会
 * 在「文件写坏」「时钟错乱」时静默给出假绿灯。
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendCardRender, extractSignaturePhrases, readCardRenderHashes } from "../card-render-ledger.js";

const dirs: string[] = [];
function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "card-render-ledger-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const H1 = "a".repeat(64);
const H2 = "b".repeat(64);

function rec(ts: string, textHash: string, version = 1) {
  return { ts, textHash, version, chars: 100, teamId: "t1", userId: "u1", agentId: "a1" };
}

describe("card-render-ledger", () => {
  it("追加后可读回：hash 集合按行累加，目录不存在也会建", () => {
    const file = path.join(tmpDir(), "nested", "logs", "soul-card-renders.jsonl");
    appendCardRender(file, rec("2026-11-20T05:00:00.000Z", H1));
    appendCardRender(file, rec("2026-11-20T05:10:00.000Z", H2, 2));
    const ledger = readCardRenderHashes(file, Date.parse("2026-11-20T00:00:00.000Z"));
    expect(ledger.rows).toBe(2);
    expect([...ledger.hashes].sort()).toEqual([H1, H2]);
  });

  it("窗口按 ts 过滤：窗口外的行不计", () => {
    const file = path.join(tmpDir(), "r.jsonl");
    appendCardRender(file, rec("2026-11-20T01:00:00.000Z", H1));
    appendCardRender(file, rec("2026-11-20T05:00:00.000Z", H2));
    const ledger = readCardRenderHashes(file, Date.parse("2026-11-20T04:00:00.000Z"));
    expect(ledger.rows).toBe(1);
    expect(ledger.hashes.has(H2)).toBe(true);
    expect(ledger.hashes.has(H1)).toBe(false);
  });

  it("坏行/非法 hash/坏时间戳一律跳过，不抛异常也不冒充证据", () => {
    const file = path.join(tmpDir(), "r.jsonl");
    appendCardRender(file, rec("2026-11-20T05:00:00.000Z", H1));
    fs.appendFileSync(file, "{not json}\n", "utf8");
    fs.appendFileSync(file, JSON.stringify({ ts: "2026-11-20T05:00:00.000Z", textHash: "abc" }) + "\n", "utf8");
    fs.appendFileSync(file, JSON.stringify({ ts: "not-a-time", textHash: H2 }) + "\n", "utf8");
    const ledger = readCardRenderHashes(file, 0);
    expect(ledger.rows).toBe(1);
    expect([...ledger.hashes]).toEqual([H1]);
  });

  it("文件不存在 → 空账本（旧部署不能变成 500）", () => {
    const ledger = readCardRenderHashes(path.join(tmpDir(), "missing.jsonl"), 0);
    expect(ledger).toEqual({ rows: 0, hashes: new Set(), signatures: new Set(), firstTsMs: null });
  });

  it("签名词表随渲染行落账，回读给出签名词表与首行时刻", () => {
    const dir = tmpDir();
    const file = path.join(dir, "renders.jsonl");
    const ts1 = "2026-11-20T06:00:00.000Z";
    const ts2 = "2026-11-20T07:00:00.000Z";
    appendCardRender(file, { ...rec(ts1, H1, 1234), signatures: ["说一声", "等你拍板"] });
    appendCardRender(file, { ...rec(ts2, H2, 1235), signatures: ["要不要我"] });
    const ledger = readCardRenderHashes(file, Date.parse("2026-11-20T00:00:00.000Z"));
    expect(ledger.rows).toBe(2);
    expect(ledger.hashes.size).toBe(2);
    // 词表按行并集：v1235 换了措辞也要能和 v1234 的回复对上，否则统计窗口一跨越重启就断。
    expect([...ledger.signatures].sort()).toEqual(["要不要我", "等你拍板", "说一声"].sort());
    expect(ledger.firstTsMs).toBe(Date.parse(ts1));
  });

  it("A4 复核：租户过滤传了才隔离，不传保持旧行为（账本混了所有租户的行）", () => {
    const file = path.join(tmpDir(), "ledger-tenant.jsonl");
    const t1 = "2026-11-20T05:00:00.000Z";
    appendCardRender(file, { ...rec(t1, H1, 1), teamId: "team-a", userId: "u1", agentId: "a1" });
    appendCardRender(file, { ...rec(t1, H2, 2), teamId: "team-b", userId: "u2", agentId: "a2" });
    appendCardRender(file, { ...rec(t1, "c".repeat(64), 3), teamId: "default", userId: "default", agentId: "default" });
    const since = Date.parse("2026-11-20T00:00:00.000Z");
    // 不传 → 三行都算（旧口径，单测与老调用方不变）
    expect(readCardRenderHashes(file, since).rows).toBe(3);
    // 传了 → 只剩本租户，别人的行不得凑命中
    const scoped = readCardRenderHashes(file, since, { teamId: "team-a", userId: "u1", agentId: "a1" });
    expect(scoped.rows).toBe(1);
    expect([...scoped.hashes]).toEqual([H1]);
    // 只给 teamId 时只按 team 过滤：同租户下不同 agent 的行仍然算（不越过调用方的授权范围）
    expect(readCardRenderHashes(file, since, { teamId: "team-a" }).rows).toBe(1);
    // 给全了三段就只认这一行
    expect(readCardRenderHashes(file, since, { teamId: "team-b", userId: "u2", agentId: "a2" }).rows).toBe(1);
    expect(readCardRenderHashes(file, since, { teamId: "default" }).rows).toBe(1);
  });

  it("extractSignaturePhrases 只取「」内的短语：2–12 字、去重保序、不把整句当短语", () => {
    const card = [
      "说话：句子短，一次说一件事。爱用「说一声」「等你拍板」，也说「要不要我」。",
      "重复「说一声」不重复计数。",
      "太长的不取：「这一整句话明显超过了十二个字的长度上限」。",
      "空的不取：「」与单字「啊」也不取。",
    ].join("\n");
    expect(extractSignaturePhrases(card)).toEqual(["说一声", "等你拍板", "要不要我"]);
  });

  it("A4 复核：读法段的禁令句与「我们」段引用的用户原话都不算签名短语", () => {
    // 真实卡形状：块标题与正文用一个换行连，块之间空行分隔（见 card-v13 的 bodyOf）。
    const card = [
      "[读法] 不谈论这张卡本身：不说「我的设定」「我的特质是」这类话。",
      "性格\n句子短，爱用「说一声」「等你拍板」。",
      "我们\n他连着几轮问「你改这个干什么」，我先把根因说清。",
      "边界\n不动没被点名的文件，也说「说一声」再动手。",
    ].join("\n\n");
    // 只留 性格/说话/我们 三块；禁令句（读法块）与边界块都不进词表；
    // 「你改这个干什么」是转述用户原话，被 QUOTED_SPEECH_PREFIX 剔掉。
    expect(extractSignaturePhrases(card)).toEqual(["说一声", "等你拍板"]);
  });

  it("A4 复核：整卡没有可识别的风格块时退回整卡扫（老调用方传片段不被判死）", () => {
    expect(extractSignaturePhrases("爱用「说一声」把决定权递回去。")).toEqual(["说一声"]);
  });

});