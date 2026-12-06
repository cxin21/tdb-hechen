
const {DatabaseSync}=require('node:sqlite');
const sqliteVec=require('sqlite-vec');
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const A='m_d17f71aae4e615befeb551ea';
const B='m_1795160901488_c86257a3';
function vecOf(id){
  const r=db.prepare('SELECT embedding FROM l1_vec WHERE record_id=?').get(id);
  if(!r) return null;
  const buf=Buffer.from(r.embedding);
  return new Float32Array(buf.buffer, buf.byteOffset, buf.length/4);
}
const va=vecOf(A), vb=vecOf(B);
console.log('dims', va.length, vb.length);
function cos(x,y){let d=0,a=0,b=0;for(let i=0;i<x.length;i++){d+=x[i]*y[i];a+=x[i]*x[i];b+=y[i]*y[i];}return d/Math.sqrt(a*b);}
console.log('blob cosine', cos(va,vb).toFixed(4));
const rows=db.prepare('SELECT record_id, distance FROM l1_vec WHERE embedding MATCH ? AND k = 6').all(new Uint8Array(va.buffer, va.byteOffset, va.length*4));
for(const r of rows) console.log('  nearA', r.record_id, 'score', (1-Number(r.distance)).toFixed(4), r.record_id===B?'<== B':'');
db.close();
