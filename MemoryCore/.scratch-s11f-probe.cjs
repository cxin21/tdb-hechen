
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db', { readOnly: true });
const all = (s, ...p) => db.prepare(s).all(...p);
const ids = ['hx-23a8c9102e90','hx-501fdf1d25a5','hx-5c4ad4911c38','hx-b509db700674','hx-bfac3da2209b'];
for (const s of ids) {
  const m = all("SELECT item_id, state, merged_into FROM soul_persona WHERE merged_into LIKE ?", '%' + s + '%');
  const a = all("SELECT item_id FROM soul_persona WHERE COALESCE(aliases_json,'') LIKE ?", '%' + s + '%');
  const lg = all("SELECT at, action, item_id FROM soul_ledger WHERE COALESCE(reason,'') LIKE ? OR COALESCE(before_json,'') LIKE ?", '%' + s + '%', '%' + s + '%');
  console.log(s, 'as-host:', m.length, 'in-aliases:', a.length, 'ledger mentions:', lg.length, JSON.stringify(lg.slice(0,3)));
}
// which tenants exist in persona vs ledger
console.log('persona tenants', JSON.stringify(all("SELECT team_id, user_id, agent_id, COUNT(*) n FROM soul_persona GROUP BY 1,2,3")));
console.log('ledger tenants', JSON.stringify(all("SELECT team_id, user_id, agent_id, COUNT(*) n FROM soul_ledger GROUP BY 1,2,3")));
