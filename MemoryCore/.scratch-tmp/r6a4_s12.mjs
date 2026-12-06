
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (sql, ...p) => { try { return db.prepare(sql).all(...p); } catch (e) { return [{ error: String(e.message||e) }]; } };
const T='team-2k12lgb650', A='agt-2m7buribzz';
const vs=[1243,1255,1256,1257,1258];
const rows={};
for(const v of vs){ const r=q('SELECT ts,payload_json FROM soul_snapshots WHERE team_id=? AND agent_id=? AND version=? ORDER BY ts DESC LIMIT 1',T,A,v)[0]; if(r) rows[v]={ts:r.ts,p:JSON.parse(r.payload_json)}; }
const out={versions:Object.keys(rows)};
const textOf = v => rows[v]?.p?.text ?? '';
const linesOf = v => textOf(v).split('\n');
// line-level diff between consecutive
const diff=(a,b)=>{ const A=linesOf(a),B=linesOf(b); const setA=new Set(A),setB=new Set(B); return { removed:A.filter(x=>!setB.has(x)).map(x=>x.slice(0,150)), added:B.filter(x=>!setA.has(x)).map(x=>x.slice(0,150)) }; };
out.diff_1257_1258 = diff(1257,1258);
out.diff_1256_1257 = diff(1256,1257);
out.diff_1255_1256 = diff(1255,1256);
out.diff_1243_1255 = diff(1243,1255);
out.blocksOf = v => (rows[v]?.p?.blocks||[]).map(b=>b.title);
out.blockTitles = out.blocksOf(1258);
out.sectionsLen = (rows[1258]?.p?.blocks||[]).map(b=>({title:b.title,len:(b.text||'').length}));
out.textLen = Object.fromEntries(Object.keys(rows).map(v=>[v, textOf(Number(v)).length]));
out.payloadChars = Object.fromEntries(Object.keys(rows).map(v=>[v, rows[v].p.chars]));
console.log(JSON.stringify(out).slice(0,9000));
