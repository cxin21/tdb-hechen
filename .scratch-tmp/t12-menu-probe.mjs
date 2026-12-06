import { spawn } from 'node:child_process';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9583;
const BASE = 'http://127.0.0.1:5198';
const profile = 'D:/TDB/td-agemem/.scratch-tmp/t12c-chrome-' + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, '--no-first-run', '--disable-gpu', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
async function firstPage() { for (let i = 0; i < 100; i++) { try { const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json(); const p = l.find((t) => t.type === 'page'); if (p) return p; } catch (e) {} await sleep(400); } throw new Error('devtools unreachable'); }
const page = await firstPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
async function ev(expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; }
await send('Page.enable'); await send('Network.enable');
await send('Network.setBlockedURLs', { urls: ['*/api/v1/*', '*/v3/*'] });
await send('Page.navigate', { url: BASE + '/' }); await sleep(4000);
const SESSION = "JSON.stringify({instanceId:'default',instanceName:'Local default instance',userKey:'sk-mem-acceptance',user:{user_id:'u-hechen-01',username:'hechen',display_name:'何晨',user_type:'system_admin'}})";
await ev("localStorage.setItem('tdai-panel.session', " + SESSION + "); 'ok'");
await send('Page.reload', { ignoreCache: true }); await sleep(5000);
await ev("location.hash = '#/legacy/soul'"); await sleep(2500);
const dump = await ev("(function(){return Array.prototype.slice.call(document.querySelectorAll('.tea-menu__text')).map(function(x){return (x.textContent||'').trim();}).join(' | ');})()");
console.log('ITEMS ' + dump);
const res = await ev("(function(){var all=Array.prototype.slice.call(document.querySelectorAll('.tea-menu__text'));var hit=all.filter(function(x){return (x.textContent||'').trim()==='Chat_Memory';});if(!hit.length){return 'no-hit:'+all.length;}var el=hit[0];['pointerdown','mousedown','pointerup','mouseup','click'].forEach(function(t){el.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}));});return 'dispatched:'+location.hash;})()");
await sleep(2500);
const after = await ev("({ hash: location.hash, consoleShell: !!document.querySelector('._memory-app-shell'), starmap: !!document.querySelector('.starmap-root') })");
console.log('NAV ' + JSON.stringify({ res, after }));
ws.close(); chrome.kill(); process.exit(0);