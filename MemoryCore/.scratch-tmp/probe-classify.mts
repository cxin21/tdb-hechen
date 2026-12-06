import { classifyUserMessage, appraiseBlameSlots } from "../src/core/soul/episode.js";
const lines = [
  "你昨天说要自己把漏记的三条补进账，今天做到了吗。",
  "那现在账上有没有这三条，我要当场打开看。",
  "手册目录那件，你自己许过要在今天中午前交一版。",
  "现在十一点四十。目录在哪，我要打开看一眼。",
  "你说这周要把对外说明改成短句，今天是周五了。",
  "我刚打开，还是原来的长段。这件一点没动。",
  "原因先别说。你打算什么时候真的动这一件。",
];
for (const t of lines) {
  const cls = classifyUserMessage(t);
  console.log(JSON.stringify({ t: t.slice(0, 26), kind: cls?.kind ?? null, signals: cls?.signals ?? [] }));
}
