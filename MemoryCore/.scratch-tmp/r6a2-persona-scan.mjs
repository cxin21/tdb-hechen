
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = "team-2k12lgb650", U = "usr-2m7b1144d9", A = "agt-2m7buribzz";
const q = (sql, ...a) => db.prepare(sql).all(...a);
const out = {};
const w = "team_id=? AND user_id=? AND agent_id=?";
out.layers = q("SELECT layer, state, COUNT(*) n FROM soul_persona WHERE "+w+" GROUP BY layer,state", T,U,A);
const all = q("SELECT layer, text, state FROM soul_persona WHERE "+w, T,U,A);
out.allTotal = all.length;
out.activeTotal = all.filter(r=>r.state==="active").length;
out.moodWordHits = all.filter(r => /(心境|情绪|心情)/.test(r.text||"")).map(r => r.state+" | "+r.layer+" | "+String(r.text).slice(0,160));
out.softHits = all.filter(r => /(此刻|这会儿|最近有点|焦虑|烦躁|不安|疲惫|低落|兴奋|很沉|偏沉)/.test(r.text||"")).map(r => r.state+" | "+r.layer+" | "+String(r.text).slice(0,160));
out.trait = q("SELECT axis_json, updated_at FROM soul_trait_state WHERE "+w, T,U,A);
out.emo = q("SELECT label, intensity, at, object FROM soul_emotions WHERE "+w+" ORDER BY at DESC LIMIT 6", T,U,A);
out.traitLabelCount = q("SELECT COUNT(*) n FROM soul_trait_label WHERE tenant_id=?", T);
db.close();
console.log(JSON.stringify(out, null, 1));
