import { spawn } from 'node:child_process';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9588;
const BASE = process.env.BASE || 'http://127.0.0.1:5197';
const profile = 'D:/TDB/td-agemem/.scratch-tmp/t12-dbg-' + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new','--remote-debugging-port=' + PORT,'--user-data-dir=' + profile,'--no-first-run','--disable-gpu','--window-size=1600,1000','about:blank'], { stdio: 'ignore' });
async function firstPage(){ for(let i=0;i<80;i++){ try{ const l=await (await fetch('http://127.0.0.1:'+PORT+'/json/list')).json(); const p=l.find(t=>t.type==='page'); if(p) return p; }catch{} await sleep(400);} throw new Error('no devtools'); }
const page = await firstPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
let id=0; const pending=new Map();
ws.onmessage=(e)=>{const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
const send=(method,params={})=>new Promise((res)=>{const mid=++id;pending.set(mid,res);ws.send(JSON.stringify({id:mid,method,params}));});
const ev=async(expression)=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}); return r.result?.result?.value ?? r.result;}
await send('Page.enable');
await send('Page.navigate',{url: BASE + '/'});
await sleep(4500);
console.log('A ' + JSON.stringify(await ev("({url: location.href, ls: Object.keys(localStorage), body: document.body.innerText.slice(0,60)})")));
const sess = "JSON.stringify({instanceId:'default',instanceName:'Local default instance',userKey:'sk-mem-acceptance',user:{user_id:'u-1',username:'hechen',display_name:'何晨',user_type:'system_admin'}})";
console.log('B ' + JSON.stringify(await ev("(() => { try { localStorage.setItem('tdai-panel.session', " + sess + "); return localStorage.getItem('tdai-panel.session'); } catch (e) { return 'ERR ' + e.message; } })()")));
const sess = "JSON.stringify({instanceId:'default',instanceName:'Local default instance',userKey:'sk-mem-e2e-admin-panel-test-key',user:{user_id:'u-1',username:'hechen',display_name:'何晨',user_type:'system_admin'}})";
await ev("localStorage.setItem('tdai-panel.session', " + sess + "); window.dispatchEvent(new StorageEvent('storage', { key: 'tdai-panel.session', newValue: localStorage.getItem('tdai-panel.session') })); 'ok'");
for (let i = 0; i < 20; i++) {
  await sleep(400);
  const s = await ev("({ shell: !!document.querySelector('._memory-app-shell'), star: !!document.querySelector('.starmap-root'), body: document.body.innerText.slice(0,40) })");
  if (s && (s.shell || s.star)) { console.log('MOUNTED ' + JSON.stringify(s)); break; }
  if (i === 19) console.log('NOTMOUNTED ' + JSON.stringify(s));
}
await ev("location.hash = '#/legacy/soul'");
await sleep(2500);
console.log('SOUL ' + JSON.stringify(await ev("({ hash: location.hash, shell: !!document.querySelector('._memory-app-shell'), star: !!document.querySelector('.starmap-root'), err: document.body.innerText.includes('Unexpected Application Error'), body: document.body.innerText.slice(0,80) })")));
ws.close(); chrome.kill(); process.exit(0);
