
import { DatabaseSync } from "node:sqlite";
const fs = await import("node:fs");
const path = await import("node:path");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q=(s,...a)=>db.prepare(s).all(...a);

// (a) persona evidence -> archived l1 (dangling)
const rows = q("SELECT item_id, layer, valid_to, meta_json FROM soul_persona");
const archived = new Set(q("SELECT record_id FROM l1_archive").map(r=>r.record_id));
const live = new Set(q("SELECT record_id FROM l1_records").map(r=>r.record_id));
let evTotal=0, evArch=0, evGone=0, itemsWithArch=0, activeItemsWithArch=0;
for (const r of rows) {
  let meta={}; try { meta = JSON.parse(r.meta_json||"{}"); } catch {}
  const ev = Array.isArray(meta.evidence)? meta.evidence : [];
  let mineArch=0;
  for (const e of ev) {
    const id = String(e.recordId||""); if (!id) continue;
    evTotal++;
    if (archived.has(id)) { evArch++; mineArch++; } else if (!live.has(id)) evGone++;
  }
  if (mineArch>0) { itemsWithArch++; if (r.valid_to==null) activeItemsWithArch++; }
}
console.log("PERSONA_EVIDENCE", JSON.stringify({items:rows.length, evTotal, evArchived:evArch, evMissing:evGone, itemsWithArchivedEvidence:itemsWithArch, activeItemsWithArchivedEvidence:activeItemsWithArch}));

// (b) scene block pairwise jaccard
const base="D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/scene_blocks";
const files=fs.readdirSync(base).filter(f=>f.endsWith(".md"));
const toks=(t)=>{const s=new Set(); for(let i=0;i<t.length-1;i++){const g=t.slice(i,i+2).replace(/\s+/g,""); if(g.length===2) s.add(g);} return s;};
const sets=files.map(f=>({f, s: toks(fs.readFileSync(path.join(base,f),"utf8"))}));
const pairs=[];
for(let i=0;i<sets.length;i++)for(let j=i+1;j<sets.length;j++){
  const a=sets[i].s,b=sets[j].s; let inter=0; for(const x of a) if(b.has(x)) inter++;
  const uni=a.size+b.size-inter; if(uni>0) pairs.push([sets[i].f, sets[j].f, +(inter/uni).toFixed(3)]);
}
pairs.sort((x,y)=>y[2]-x[2]);
console.log("SCENE_PAIRS_TOP", JSON.stringify(pairs.slice(0,5)));
console.log("SCENE_PAIR_GT50", pairs.filter(p=>p[2]>=0.5).length, "of", pairs.length);
