import { spawn } from 'node:child_process';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9577;
const BASE = process.env.BASE || 'http://127.0.0.1:5197';
const profile = 'D:/TDB/td-agemem/.scratch-tmp/t12-chrome-' + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + profile, '--no-first-run', '--disable-gpu',
  '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });

async function firstPage() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
      const p = list.find((t) => t.type === 'page');
      if (p) return p;
    } catch { /* not up */ }
    await sleep(400);
  }
  throw new Error('devtools unreachable');
}

const page = await firstPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise((res) => {
  const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params }));
});
async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
}
const SNAP = "({ hash: location.hash, ready: document.readyState, text: (document.body ? document.body.innerText : '').slice(0, 160), err: (document.body ? document.body.innerText : '').includes('Unexpected Application Error'), consoleShell: !!document.querySelector('._memory-app-shell'), starmap: !!document.querySelector('.starmap-root') })";

await send('Page.enable');
await send('Network.enable');
// 阻断所有元数据/网关请求：无效 userKey 会让任意 meta 请求返回 401，触发 onUnauthorized 清会话退回登录门，
// 从而看不到两个壳。阻断后前端只渲染骨架，路由行为仍可观测。
await send('Network.setBlockedURLs', { urls: ['*/api/v1/*', '*/v3/*'] });

await send('Page.navigate', { url: BASE + '/' });
await sleep(4000);
const SESSION = "JSON.stringify({instanceId:'default',instanceName:'Local default instance',userKey:'sk-mem-acceptance',user:{user_id:'u-hechen-01',username:'hechen',display_name:'何晨',user_type:'system_admin'}})";
await ev("localStorage.setItem('tdai-panel.session', " + SESSION + "); 'ok'");
await send('Page.reload', { ignoreCache: true });
let boot = null;
for (let i = 0; i < 40; i++) {
  await sleep(500);
  boot = await ev(SNAP);
  if (boot && boot.ready === 'complete' && (boot.consoleShell || boot.starmap)) break;
}
const bootRow = { hash: boot ? boot.hash : null, consoleShell: boot ? boot.consoleShell : null, starmap: boot ? boot.starmap : null, sess: await ev("localStorage.getItem('tdai-panel.session') !== null") };

const cases = [
  '#/legacy/wiki', '#/legacy/code', '#/legacy/skills', '#/legacy/memory', '#/legacy/soul',
  '#/legacy/team/members', '#/legacy/team/agents', '#/legacy/team/api-keys', '#/legacy/settings',
  '#/legacy', '#/chat_memory', '#/legacy/unknown-page', '#/soul', '#/wiki',
];

const rows = [];
for (const hash of cases) {
  await ev("location.hash = '#/'");
  await sleep(700);
  await ev("location.hash = " + JSON.stringify(hash));
  await sleep(1800);
  let prev = null;
  let snap = null;
  for (let i = 0; i < 25; i++) {
    await sleep(400);
    snap = await ev(SNAP);
    if (!snap) continue;
    const key = [snap.hash, snap.consoleShell, snap.starmap, snap.err, snap.text.length].join('|');
    if (prev !== null && prev === key && snap.ready === 'complete') break;
    prev = key;
  }
  rows.push({ want: hash, got: snap ? snap.hash : null, hashKept: !!snap && snap.hash === hash,
    consoleShell: snap ? snap.consoleShell : null, starmap: snap ? snap.starmap : null,
    error: snap ? snap.err : null, text: snap ? snap.text.slice(0, 70) : '' });
}
console.log('BOOT ' + JSON.stringify(bootRow));
console.log(JSON.stringify(rows, null, 2));
ws.close();
chrome.kill();
process.exit(0);
