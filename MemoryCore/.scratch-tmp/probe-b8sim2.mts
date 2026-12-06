import { DatabaseSync } from "node:sqlite";
import { driftTraits } from "../src/core/soul/trait-drift.js";
import { SOUL_AXES, emptyAxisVector } from "../src/core/soul/traits.js";

const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r39-db2.db", { readOnly: true });
const rows = db.prepare("SELECT day, episode_id, kind FROM soul_episodes ORDER BY day, at").all();
const byDay = new Map();
for (const r of rows) { const l = byDay.get(r.day) ?? []; l.push(r); byDay.set(r.day, l); }
const days = [...byDay.keys()].sort();
const seed = emptyAxisVector();
SOUL_AXES.forEach((a, i) => { seed[a] = [0.1221,0.0443,0.1454,0.1156,0.0723,0][i]; });

const patterns = {
  A: (ep) => {
    const v = [{ axis: "rigor", delta: 1 }];
    if (/correction|complaint/.test(ep.kind)) v.push({ axis: "openness", delta: 1 });
    else if (ep.kind === "decision") v.push({ axis: "agency", delta: 1 });
    return v;
  },
  B: (ep) => {
    const v = [{ axis: "rigor", delta: 1 }];
    if (/correction|complaint|pressure/.test(ep.kind)) v.push({ axis: "openness", delta: 1 });
    else if (ep.kind === "decision") v.push({ axis: "agency", delta: 1 });
    else if (ep.kind === "praise") v.push({ axis: "warmth", delta: 1 });
    return v;
  },
  C: (ep) => {
    if (/correction|complaint|pressure/.test(ep.kind)) return [{ axis: "rigor", delta: 1 }, { axis: "openness", delta: 1 }];
    if (ep.kind === "decision" || ep.kind === "work") return [{ axis: "rigor", delta: 1 }, { axis: "agency", delta: 1 }];
    return [{ axis: "rigor", delta: 1 }];
  },
};
for (const [name, fn] of Object.entries(patterns)) {
  let state = { ...seed };
  let axisDrifts = 0, tickChanged = 0;
  for (const day of days) {
    const eps = byDay.get(day);
    const votes = eps.flatMap((ep) => fn(ep).map((v) => ({ ...v, episodeId: ep.episode_id })));
    const res = driftTraits(state, votes, { newEpisodeIds: eps.map((e) => e.episode_id) });
    state = res.state;
    const n = res.axes.filter((a) => a.delta !== 0).length;
    axisDrifts += n; if (n) tickChanged += 1;
  }
  const deltas = SOUL_AXES.map((a, i) => [a, Number((state[a] - seed[a]).toFixed(4))]);
  const moved = deltas.filter(([, d]) => Math.abs(d) > 0.05);
  const l1 = SOUL_AXES.reduce((s, a) => s + Math.abs(state[a]), 0);
  console.log(name, "moved=" + moved.length, JSON.stringify(deltas), "l1=" + l1.toFixed(4), "axisDrifts=" + axisDrifts, "ticksChanged=" + tickChanged);
}
