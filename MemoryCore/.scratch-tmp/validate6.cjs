
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const t = { teamId:'team-2k12lgb650', userId:'usr-2m7b1144d9', agentId:'agt-2m7buribzz' };
const ids = ['human:pp-2717f18fed4f','human:pp-2717f18fed4f-0b09d392','human:pp-0a9ee8daa417-3d5121da','human:pp-0a9ee8daa417-7869daa7','human:pp-0a9ee8daa417-ed900275','human:pp-0a9ee8daa417-10a01280','values:d78f6c2d13faeb1c'];
for (const id of ids) {
  const r = db.prepare('SELECT item_id,state,valid_from,valid_to,created_at,updated_at,substr(text,1,40) AS txt FROM soul_persona WHERE item_id=? AND team_id=? AND user_id=? AND agent_id=?').all(id, t.teamId, t.userId, t.agentId);
  console.log(JSON.stringify(r[0] ?? { item_id:id, missing:true }));
}
const cnt = db.prepare("SELECT state, COUNT(*) c, SUM(CASE WHEN valid_to IS NOT NULL AND valid_to<>'' THEN 1 ELSE 0 END) vto FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY state").all(t.teamId,t.userId,t.agentId);
console.log('STATE ' + JSON.stringify(cnt));
db.close();
