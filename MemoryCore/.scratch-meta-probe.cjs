
const { DatabaseSync } = require('node:sqlite');
const files = [
  'D:/TDB/data/metadata/tdai_metadata_default/metadata.db',
  'D:/TDB/data/metadata/tdai_metadata_team-2k12lgb650/metadata.db',
];
for (const f of files) {
  try {
    const db = new DatabaseSync(f, { readOnly: true });
    const tabs = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r => r.name);
    const hasPersona = tabs.includes('meta_agent_persona');
    const agents = db.prepare("SELECT agent_id, name, team_id, updated_at FROM meta_agents ORDER BY updated_at DESC LIMIT 6").all();
    let persona = [];
    if (hasPersona) persona = db.prepare("SELECT agent_id, name, team_id, updated_at FROM meta_agent_persona ORDER BY updated_at DESC LIMIT 8").all();
    console.log('==', f);
    console.log('  tables', tabs.length, 'hasPersona', hasPersona);
    console.log('  agents', JSON.stringify(agents));
    console.log('  persona', JSON.stringify(persona));
    db.close();
  } catch (e) { console.log('==', f, 'ERR', String(e).slice(0,120)); }
}
