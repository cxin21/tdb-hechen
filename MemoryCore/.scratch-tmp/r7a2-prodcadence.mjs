
import { integrateMood, baselineToneOf, renderMoodLine, moodBiasLine } from "file:///D:/TDB/td-agemem/MemoryCore/src/core/soul/emotion.ts";
const cfg = { moodHalfLifeHours: 48 };
let seq = 0;
const mk = (t,v) => ({ valence:v, arousal:0.6, intensity:0.8, halfLifeHours:3, at:t, label:"恼火", object:"X", dominance:0.5, id:"e"+(seq++) });
const base = () => ({ valence:0, arousal:0.3, baselineValence:0, baselineArousal:0.3, dominance:0.5, baselineDominance:0.5, sampleCount:0, updatedAt:"2026-01-01T00:00:00.000Z", moodHalfLifeHours:48 });
function sim(badDays, eventsPerDay, tickMin, silentDays) {
  let st = base();
  const start = Date.parse("2026-01-01T00:00:00.000Z");
  const tickMs = tickMin*60000;
  const perDayTicks = Math.round(1440/tickMin);
  // bad days: distribute events evenly inside each day; tick every tickMin
  let evIdx = 0;
  const badTotal = badDays*eventsPerDay;
  const badSpanTicks = badDays*perDayTicks;
  const evSlots = new Set();
  for (let i=0;i<badTotal;i++) evSlots.add(Math.floor((i+0.5)*badSpanTicks/badTotal));
  const totalTicks = badSpanTicks + Math.round(silentDays*perDayTicks);
  const snaps = [];
  for (let k=1;k<=totalTicks;k++){
    const now = new Date(start + k*tickMs).toISOString();
    const evs = evSlots.has(k-1) ? [mk(new Date(start+(k-1)*tickMs).toISOString(), -0.7)] : [];
    st = integrateMood(st, evs, now, cfg);
    if (k===badSpanTicks || k===badSpanTicks+perDayTicks || k===totalTicks) snaps.push({k, st:{...st}});
  }
  const tone = (s)=>baselineToneOf({valence:s.valence,arousal:s.arousal,baselineValence:s.baselineValence,baselineArousal:s.baselineArousal,sampleCount:s.sampleCount,moodHalfLifeHours:48});
  console.log("--- badDays="+badDays+" ev/day="+eventsPerDay+" tick="+tickMin+"min silent="+silentDays+"d");
  for (const s of snaps) {
    const t = tone(s.st);
    const dv = s.st.valence - s.st.baselineValence;
    console.log("  k="+s.k+" v="+s.st.valence.toFixed(4)+" bv="+s.st.baselineValence.toFixed(4)+" dv="+dv.toFixed(4)+" n="+s.st.sampleCount+" tone="+t.text+" tier="+t.tier);
  }
  const last = snaps[snaps.length-1].st;
  const mb = moodBiasLine(last, { episode:{object:"X"}, threshold:0.15 });
  console.log("  moodBiasLine at end =", mb===null?"null":mb);
  console.log("  renderMoodLine at end =", JSON.stringify(renderMoodLine(last,{threshold:0.075})));
}
sim(5,20,10,365);
sim(1,20,10,365);
sim(1,20,10,30);
sim(1,5,10,365);
