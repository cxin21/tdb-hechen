import { describe, expect, it } from "vitest";
import { sameTopic, topicOf } from "../topic-phrase.js";

describe("topicOf：稳定短指称（ADR-0055）", () => {
  it("疑问句切掉疑问尾，留下话题", () => {
    expect(topicOf("对账脚本你到底什么时候给我？")).toBe("对账脚本");
    expect(topicOf("注入预算又超了，这次怎么压？")).toBe("注入预算");
  });

  it("陈述句切掉谓语，留下话题", () => {
    expect(topicOf("答复语气不行，这么说太生硬")).toBe("答复语气");
    expect(topicOf("这个模块太慢")).toBe("模块");
    expect(topicOf("召回链路漏了投影")).toBe("召回链路");
  });

  it("同一件事的两种说法压成同一个指称（跨句配对的判据）", () => {
    expect(topicOf("注入预算又超了，这次怎么压？")).toBe(topicOf("注入预算再超就别发了"));
    expect(sameTopic("对账脚本你到底什么时候给我？", "对账脚本我已经发了")).toBe(true);
  });

  it("赘尾与语义前缀都剥掉", () => {
    expect(topicOf("门禁这块")).toBe("门禁");
    expect(topicOf("提问：注入预算又超了")).toBe("注入预算");
  });

  it("抽不到就返回空串，绝不退回整句", () => {
    expect(topicOf("我想把门禁这块补完")).toBe("");
    expect(topicOf("算了，随你")).toBe("");
    expect(topicOf("")).toBe("");
    expect(topicOf("这件事")).toBe("");
    expect(topicOf("the billing script is late")).toBe("billing script");
    // 40 字无谓语的整句不是标题，也不是话题
    expect(topicOf("把召回链路里的投影表按新的口径重新跑一遍并留下证据")).toBe("");
  });

  it("英文句子也压得出短指称：按功能词截，不按字数切", () => {
    expect(topicOf("the billing script is late")).toBe("billing script");
    expect(topicOf("billing script keeps breaking")).toBe("billing script");
    expect(sameTopic("the billing script is late", "billing script keeps breaking")).toBe(true);
    expect(topicOf("is it broken again")).toBe("");
    expect(topicOf("the the the")).toBe("");
  });

  it("超长短语不硬截：先按并列取第一段，再按「的」取中心词", () => {
    expect(topicOf("注入预算和回顾并行的方案压不住了")).toBe("注入预算");
    expect(topicOf("新口径下召回链路里投影表的重跑方案")).toBe("重跑方案");
  });

  it("sameTopic 不把两个不同话题判成同一件", () => {
    expect(sameTopic("注入预算又超了", "对账脚本还没到")).toBe(false);
    expect(sameTopic("", "")).toBe(false);
  });
});