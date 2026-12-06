import fs from "node:fs";
const R = "../.scratch/probe/";
const c = JSON.parse(fs.readFileSync(R+"card.json","utf8")).data;
const s = JSON.parse(fs.readFileSync(R+"stats.json","utf8")).data;
console.log("CARD version",c.version,"chars",c.chars,"dirty",c.dirty,"seeded",c.seeded);
console.log("BLOCKS", JSON.stringify(c.blocks).slice(0,900));
console.log("WARN", JSON.stringify(c.warnings).slice(0,300));
console.log("TEXT>>>", String(c.text).slice(0,1200));
console.log("STATS>>>", JSON.stringify(s).slice(0,1400));
