import { describe, expect, it } from "vitest";
import {
  PRESENCE_QUOTE_MAX_CHARS,
  pickLastUserUtterance,
  presenceStamp,
  renderPresenceLine,
} from "../presence-line.js";

/**
 * ADR-0042 在场感：久别必须带一个可核对的时刻与一句逐字原话。
 * 这些用例守三件事：只认他说的、时刻按档案时区（东八区）报、超长只报时刻不引半句。
 */
describe("presence-line：在场感的事实行", () => {
  it("取他最后说的那句：两条他说的取更晚的那条", () => {
    const utterance = pickLastUserUtterance(
      [
        { at: "2026-11-10T09:00:00.000Z", quote: { role: "user", text: "先看日志", recordId: "r1" } },
        { at: "2026-11-11T08:30:00.000Z", quote: { role: "user", text: "先把结论给我", recordId: "r2" } },
      ],
      "2026-11-12T12:00:00.000Z",
    );
    expect(utterance?.text).toBe("先把结论给我");
    expect(utterance?.atMs).toBe(Date.parse("2026-11-11T08:30:00.000Z"));
  });

  it("她自己的话不算：role=assistant 的行整条跳过", () => {
    const utterance = pickLastUserUtterance(
      [{ at: "2026-11-11T08:30:00.000Z", quote: { role: "assistant", text: "我把结论给你", recordId: "r1" } }],
      "2026-11-12T12:00:00.000Z",
    );
    expect(utterance).toBeUndefined();
  });

  it("引文自己的时刻优先：quote.at 覆盖 episode.at", () => {
    const utterance = pickLastUserUtterance(
      [{ at: "2026-11-01T00:00:00.000Z", quote: { role: "user", text: "就这样", recordId: "r1", at: "2026-11-12T10:00:00.000Z" } }],
      "2026-11-12T12:00:00.000Z",
    );
    expect(utterance?.atMs).toBe(Date.parse("2026-11-12T10:00:00.000Z"));
  });

  it("晚于 now 的读数不算发生过", () => {
    const utterance = pickLastUserUtterance(
      [{ at: "2026-11-13T08:30:00.000Z", quote: { role: "user", text: "明天见", recordId: "r1" } }],
      "2026-11-12T12:00:00.000Z",
    );
    expect(utterance).toBeUndefined();
  });

  it("时刻按档案时区报：UTC 08:30 是东八区 16:30", () => {
    expect(presenceStamp(Date.parse("2026-11-11T08:30:00.000Z"))).toBe("11-11 16:30");
    // 跨日：UTC 20:00 → 次日 04:00
    expect(presenceStamp(Date.parse("2026-11-11T20:00:00.000Z"))).toBe("11-12 04:00");
  });

  it("不到 24 小时不说久别：这一档由场合行交代", () => {
    const line = renderPresenceLine({
      utterance: { atMs: Date.parse("2026-11-12T09:00:00.000Z"), text: "先跑一遍" },
      nowIso: "2026-11-12T12:00:00.000Z",
    });
    expect(line).toBe("");
  });

  it("到了 24 小时就给时刻与原话", () => {
    const line = renderPresenceLine({
      utterance: { atMs: Date.parse("2026-11-11T08:30:00.000Z"), text: "先把结论给我。" },
      nowIso: "2026-11-12T12:00:00.000Z",
    });
    // 行尾句号去掉：引用的是他的话，不是贴一整句标点
    expect(line).toBe("上次说话：11-11 16:30「先把结论给我」");
  });

  it("引文过长只报时刻，不引半句", () => {
    const long = "这".repeat(PRESENCE_QUOTE_MAX_CHARS + 1);
    const line = renderPresenceLine({
      utterance: { atMs: Date.parse("2026-11-11T08:30:00.000Z"), text: long },
      nowIso: "2026-11-12T12:00:00.000Z",
    });
    expect(line).toBe("上次说话：11-11 16:30");
  });

  it("整行超预算就整行丢，不切半句", () => {
    const line = renderPresenceLine({
      utterance: { atMs: Date.parse("2026-11-11T08:30:00.000Z"), text: "先把结论给我" },
      nowIso: "2026-11-12T12:00:00.000Z",
      maxChars: 10,
    });
    expect(line).toBe("");
  });

  it("空白折叠：换行与多余空格压成一个，且不留行尾标点", () => {
    const utterance = pickLastUserUtterance(
      [{ at: "2026-11-11T08:30:00.000Z", quote: { role: "user", text: "  先看\n日志，  ", recordId: "r1" } }],
      "2026-11-12T12:00:00.000Z",
    );
    expect(utterance?.text).toBe("先看 日志");
  });

  it("没有可核对的原话就不编：空串", () => {
    expect(renderPresenceLine({ nowIso: "2026-11-12T12:00:00.000Z" })).toBe("");
  });
});