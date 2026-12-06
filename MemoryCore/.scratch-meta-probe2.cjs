
const { DatabaseSync } = require('node:sqlite');
const files = [
  'D:/TDB/data/metadata/tdai_metadata_default/metadata.db',
  'D:/TDB/data/metadata/tdai_metadata_e2e-test/metadata.db',
  'D:/TDB/data/metadata/tdai_metadata_team-2k12lgb650/metadata.db',
];
const TARGET = 'agt-2m7buribzz';
for (const f of files) {
  try {
    const db = new DatabaseSync(f, { readOnly: true });
    const tabs = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
    const out = { file: f };
    if (tabs.includes('meta_agents')) {
      out.agentsTotal = db.prepare('SELECT COUNT(*) c FROM meta_agents').get().c;
      out.target = db.prepare('SELECT agent_id, name, team_id, status FROM meta_agents WHERE agent_id = ?').all(TARGET);
      out.namesSample = db.prepare('SELECT agent_id, team_id, name, status FROM meta_agents ORDER BY updated_at DESC LIMIT 12').all();
    }
    if (tabs.includes('meta_agent_persona')) {
      out.personaTarget = db.prepare('SELECT agent_id, name FROM meta_agent_persona WHERE agent_id = ?').all(TARGET);
      out.personaCount = db.prepare('SELECT COUNT(*) c FROM meta_agent_persona').get().c;
    }
    console.log(JSON.stringify(out));
    db.close();
  } catch (e) { console.log('ERR', f, String(e).slice(0,100)); }
}
