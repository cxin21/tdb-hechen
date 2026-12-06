
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const EMPTY='aede7a671b0153f80d5664d81daf03f8cb6f337447b2c24cad66c2184bc3a810';
const out={};
out.files = fs.readdirSync('D:/TDB/data/logs').filter(f=>f.includes('persona-injection')||f.includes('soul-card'));
const read = p => fs.existsSync(p) ? fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean) : [];
const main = read('D:/TDB/data/logs/persona-injection.jsonl');
const rot = read('D:/TDB/data/logs/persona-injection.jsonl.1');
out.sizes = { main: main.length, rot: rot.length };
const all=[...rot,...main];
const now=Date.now(), since=now-6*3600*1000;
const win=all.filter(o=>Date.parse(o.ts)>=since);
const isProd=o=>o.identity===T+'/'+U+'/'+A;
out.win = win.length;
out.prodIdentityRows = win.filter(isProd).length;
out.prodByEvent = win.filter(isProd).reduce((m,o)=>(m[o.event]=(m[o.event]||0)+1,m),{});
// sessions with cardHash in window
const srH = win.filter(o=>o.event==='section-read'&&typeof o.cardHash==='string');
out.srWithHash = srH.length;
out.srEmptyCardHashRows = srH.filter(o=>o.cardHash===EMPTY).length;
out.emptyHashAll = all.filter(o=>o.cardHash===EMPTY).length;
const hashSessions = new Set(srH.map(o=>o.sessionId));
const boundSessions = new Set(all.filter(o=>o.event==='card-bound').map(o=>o.sessionId));
const inhSessions = new Set(all.filter(o=>o.event==='card-inherited').map(o=>o.sessionId));
out.sessions = { hashSessions: hashSessions.size, boundInAll: boundSessions.size, inheritedInAll: inhSessions.size };
out.hashNoBind = [...hashSessions].filter(s=>!boundSessions.has(s));
out.hashNoBindButInherited = out.hashNoBind.filter(s=>inhSessions.has(s)).length;
out.inheritedSample = all.filter(o=>o.event==='card-inherited').slice(-2);
out.prodCardBound = all.filter(o=>o.event==='card-bound'&&isProd(o));
// ledger: does tenant have empty-card render? and which hashes matched
const led = read('D:/TDB/data/logs/soul-card-renders.jsonl').filter(o=>(o.teamId===T)&&(o.agentId===A));
out.ledgerProd = { rows: led.length, distinctHash: new Set(led.map(o=>o.textHash)).size, emptyRows: led.filter(o=>o.textHash===EMPTY).length, versions: [...new Set(led.map(o=>o.version))].slice(0,6) };
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p)}catch(e){return [{error:String(e.message||e)}]}};
out.calibration = q('SELECT * FROM soul_calibration WHERE team_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 3',T,A);
out.personaRow = q('SELECT length(text) len, updated_at FROM soul_persona WHERE team_id=? AND agent_id=?',T,A);
console.log(JSON.stringify(out).slice(0,8000));
