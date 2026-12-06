import { readFileSync } from "node:fs";
import { extractSignaturePhrases } from "../src/core/soul/card-render-ledger.js";
const j = JSON.parse(readFileSync("/tmp/card.json", "utf8"));
const t = j.data.text as string;
console.log("chars", t.length);
console.log("sigs", JSON.stringify(extractSignaturePhrases(t)));
