import { readFileSync } from "node:fs";
import { extractSignaturePhrases } from "../src/core/soul/card-render-ledger.js";
const c = JSON.parse(readFileSync("D:/TDB/.scratch-tmp-r7-card.json", "utf8"));
const t = c.text ?? c.data?.text ?? "";
console.log("len", t.length);
const sigs = extractSignaturePhrases(t);
console.log("count", sigs.length);
console.log("sigs", JSON.stringify(sigs));
