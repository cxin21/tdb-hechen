import { extractAffectReferent } from "../src/core/soul/emotion.js";

const LINES = [
  "你昨天说要自己把漏记的三条补进账，今天做到了吗。",
  "那现在账上有没有这三条，我要当场打开看。",
  "我抽一条看，日期是十月六号，对得上原发生日。",
  "行。下一条你自己盯着，别等我来问了再动。",
  "手册目录那件，你自己许过要在今天中午前交一版。",
  "现在十一点四十。目录在哪，我要打开看一眼。",
  "我打开了，八项都在，说明也在，能对上原件。",
  "你说这周要把对外说明改成短句，今天是周五了。",
  "我刚打开，还是原来的长段。这件一点没动。",
  "原因先别说。你打算什么时候真的动这一件。",
  "行。那这件先挂着，你别再提那句答应过自己。",
  "何晨指出这版空行校验不对",
  "何晨又说空行校验还是不对",
];
for (const t of LINES) {
  const ref = extractAffectReferent(t);
  console.log(JSON.stringify({ text: t, len: t.length, referent: ref ?? "(undefined)" }));
}
