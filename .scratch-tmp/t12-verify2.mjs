import { spawn } from 'node:child_process';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = Number(process.env.PORT || 9581);
const BASE = process.env.BASE || 'http://127.0.0.1:5197';
const profile = 'D:/TDB/td-agemem/.scratch-tmp/t12b-chrome-' + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, '--no-first-run', '--disable-gpu', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
async function firstPage() {
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
      const p = list.find((t) => t.type === 'page');
      if (p) return p;
    } catch (e) { /* not up yet */ }
    await sleep(400);
  }
  throw new Error('devtools unreachable');
}
const page = await firstPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
async function ev(expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; }
const SNAP = "({ hash: location.hash, ready: document.readyState, text: (document.body ? document.body.innerText : '').slice(0, 200), err: (document.body ? document.body.innerText : '').includes('Unexpected Application Error'), consoleShell: !!document.querySelector('._memory-app-shell'), starmap: !!document.querySelector('.starmap-root') })";
await send('Page.enable');
await send('Network.enable');
await send('Network.setBlockedURLs', { urls: ['*/api/v1/*', '*/v3/*'] });
await send('Page.navigate', { url: BASE + '/' });
await sleep(4000);
const SESSION = "JSON.stringify({instanceId:'default',instanceName:'Local default instance',userKey:'sk-mem-acceptance',user:{user_id:'u-hechen-01',username:'hechen',display_name:'何晨',user_type:'system_admin'}})";
await ev("localStorage.setItem('tdai-panel.session', " + SESSION + "); 'ok'");
await send('Page.reload', { ignoreCache: true });
let boot = null;
for (let i = 0; i < 40; i++) { await sleep(500); boot = await ev(SNAP); if (boot && boot.ready === 'complete' && (boot.consoleShell || boot.starmap)) break; }
console.log('BOOT ' + JSON.stringify({ hash: boot ? boot.hash : null, consoleShell: boot ? boot.consoleShell : null, starmap: boot ? boot.starmap : null }));
const cases = [
  '#/legacy/wiki', '#/legacy/code', '#/legacy/skills', '#/legacy/memory', '#/legacy/soul',
  '#/legacy/team/members', '#/legacy/team/agents', '#/legacy/team/api-keys', '#/legacy/settings',
  '#/legacy', '#/chat_memory', '#/legacy/unknown-page',
];
const rows = [];
for (const hash of cases) {
  await ev("location.hash = '#/'");
  await sleep(900);
  await ev('location.hash = ' + JSON.stringify(hash));
  let prev = null; let snap = null;
  for (let i = 0; i < 30; i++) {
    await sleep(400);
    snap = await ev(SNAP);
    if (!snap) continue;
    const key = [snap.hash, snap.consoleShell, snap.starmap, snap.err, snap.text.length].join('|');
    if (prev !== null && prev === key && snap.ready === 'complete') break;
    prev = key;
  }
  rows.push({ want: hash, got: snap ? snap.hash : null, hashKept: !!snap && snap.hash === hash, consoleShell: snap ? snap.consoleShell : null, starmap: snap ? snap.starmap : null, error: snap ? snap.err : null, text: snap ? snap.text.slice(0, 80).replace(/\s+/g, ' ') : '' });
}
console.log('CASES ' + JSON.stringify(rows, null, 2));
// 双向可达实测：在 /legacy/soul 上点顶栏「回星图」，应从 /legacy/soul 回到 /soul 的星图壳
await ev("location.hash = '#/'");
await sleep(900);
await ev("location.hash = '#/legacy/soul'");
await sleep(2500);
const clicked = await ev("(function(){var bs=Array.prototype.slice.call(document.querySelectorAll('button'));var b=bs.filter(function(x){return (x.textContent||'').trim()==='回星图';})[0];if(!b){return 'no-button';}b.click();return 'clicked';})()");
await sleep(2500);
const afterBack = await ev(SNAP);
console.log('BACK ' + JSON.stringify({ clicked, hash: afterBack ? afterBack.hash : null, starmap: afterBack ? afterBack.starmap : null, consoleShell: afterBack ? afterBack.consoleShell : null, err: afterBack ? afterBack.err : null, text: afterBack ? afterBack.text.slice(0, 80).replace(/\s+/g, ' ') : '' }));
// 旧控制台侧栏点击不应把用户带回星图壳：在 /legacy/soul 点侧栏「记忆」
await ev("location.hash = '#/legacy/soul'");
await sleep(2500);
const navClicked = await ev("(function(){var els=Array.prototype.slice.call(document.querySelectorAll('[class*=menu] li, [class*=menu] a, li, [role=menuitem]'));var t=els.filter(function(x){return (x.textContent||'').trim()==='记忆';})[0];if(!t){return 'no-menu:' + els.length;}t.click();return 'clicked';})()");
await sleep(2500);
const afterMenu = await ev(SNAP);
console.log('MENU ' + JSON.stringify({ navClicked, hash: afterMenu ? afterMenu.hash : null, consoleShell: afterMenu ? afterMenu.consoleShell : null, starmap: afterMenu ? afterMenu.starmap : null }));
ws.close();
chrome.kill();
process.exit(0);