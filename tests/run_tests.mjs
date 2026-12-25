#!/usr/bin/env node
/* 维生素速查表 PWA 无头自检（仅依赖 Node 内置模块 + 本机 Chrome CDP）
 * 运行：node tests/run_tests.mjs
 * 截图归档到 %TEMP%\workbuddy\vitamin-pwa\（不进项目目录）
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOT_DIR = path.join(os.tmpdir(), 'workbuddy', 'vitamin-pwa');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CDP_PORT = 9337;
const TYPES = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png'};

let passed = 0, failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.log('  FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
function eq(name, actual, expect) {
  ok(name, actual === expect, 'actual=' + JSON.stringify(actual) + ' expect=' + JSON.stringify(expect));
}

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, {'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store, max-age=0', 'Pragma': 'no-cache'});
  fs.createReadStream(file).pipe(res);
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const BASE = `http://127.0.0.1:${PORT}/`;
fs.mkdirSync(SHOT_DIR, {recursive: true});

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  '--force-device-scale-factor=1', `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${path.join(SHOT_DIR, 'prof-test')}`, '--window-size=1440,1000', 'about:blank'
], {stdio: 'ignore'});

let ws;
const errors = [];
try {
  let target;
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
      target = list.find(t => t.type === 'page');
      if (target) break;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  if (!target) throw new Error('CDP target not ready');

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const {resolve, reject} = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push('exception: ' + (m.params.exceptionDetails.text || '') + ' ' +
        (m.params.exceptionDetails.exception?.description || ''));
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('console.error: ' + m.params.args.map(a => a.value || a.description).join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params}));
  });
  const ev = async expr => {
    const r = await send('Runtime.evaluate', {expression: expr, returnByValue: true, awaitPromise: true});
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  const nav = async (w, h, url = BASE) => {
    await send('Emulation.setDeviceMetricsOverride', {width: w, height: h, deviceScaleFactor: 1, mobile: w <= 500});
    await send('Page.navigate', {url: 'about:blank'});
    await new Promise(r => setTimeout(r, 100));
    await send('Page.navigate', {url});
    await new Promise(r => setTimeout(r, 700));
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await nav(1440, 1000);

  console.log('\n[1] 加载与默认状态');
  eq('版本号显示 v1.0', await ev(`document.getElementById('brandVer').textContent.trim()`), 'v1.0');
  eq('默认列出全部 13 种', await ev(`document.querySelectorAll('#tbody tr').length`), 13);
  ok('默认关键字为空', await ev(`document.getElementById('kw').value === ''`));
  ok('默认检索范围为仅症状', await ev(`window.__vitaminApp.getState().scope === 'symptom'`));
  eq('成人基准行显示 18–29', await ev(`document.querySelector('#tbody .dose-row .who').textContent`), '成人 18–29');
  ok('默认儿童档为 4–6 岁', await ev(`document.querySelector('#tbody .dose-row.child .who').textContent.includes('4–6 岁')`));

  console.log('\n[2] 症状反查与匹配逻辑');
  await ev(`window.__vitaminApp.setKeywords('贫血, 麻木')`);
  eq('仅症状 OR 命中 8 种', await ev(`window.__vitaminApp.getMatchedIds().join(',')`), 'E,B1,B5,B6,B7,B9,B12,C');
  ok('命中关键词有高亮', await ev(`document.querySelectorAll('#tbody mark').length > 0`));
  ok('有命中原因标签', await ev(`document.querySelectorAll('#tbody .hit').length === 8`));
  await ev(`window.__vitaminApp.setLogic('and')`);
  eq('仅症状 AND 命中 3 种', await ev(`window.__vitaminApp.getMatchedIds().join(',')`), 'E,B6,B12');
  await ev(`window.__vitaminApp.setLogic('or'); window.__vitaminApp.setKeywords('华法林')`);
  eq('仅症状下不误命中人群词', await ev(`window.__vitaminApp.getMatchedIds().length`), 0);
  await ev(`window.__vitaminApp.setScope('people')`);
  eq('仅人群下命中华法林 K', await ev(`window.__vitaminApp.getMatchedIds().join(',')`), 'K');
  await ev(`window.__vitaminApp.setScope('symptom'); window.__vitaminApp.setKeywords('b12')`);
  eq('仅症状下别名 b12 唯一命中 B₁₂', await ev(`window.__vitaminApp.getMatchedIds().join(',')`), 'B12');
  await ev(`window.__vitaminApp.setScope('all')`);
  ok('全部列下 b12 含 B12（并含正文提及 B₁₂ 的 B9）',
    await ev(`['B9','B12'].every(x=>window.__vitaminApp.getMatchedIds().includes(x))`));
  await ev(`window.__vitaminApp.setScope('symptom'); window.__vitaminApp.setKeywords('')`);

  console.log('\n[3] 剂量档联动（中国 DRIs 2023）');
  eq('4–6 岁 维生素A 儿童推荐量', await ev(`window.__vitaminApp.doseOf('A','4-6')[0]`), '男390/女380 μgRAE');
  await ev(`window.__vitaminApp.setDose('12-14')`);
  eq('12–14 岁 维生素A 儿童推荐量', await ev(`window.__vitaminApp.doseOf('A','12-14')[0]`), '男780/女730 μgRAE');
  ok('表头同步 12–14 岁', await ev(`document.getElementById('doseHead').textContent.includes('12–14 岁')`));
  await ev(`window.__vitaminApp.setDose('preg-mid')`);
  eq('孕中期 维生素A 推荐量', await ev(`window.__vitaminApp.doseOf('A','preg-mid')[0]`), '730 μgRAE');
  ok('孕期子档展开 3 个', await ev(`document.querySelectorAll('#subChips .chip').length`), 3);
  await ev(`window.__vitaminApp.setDose('lactation')`);
  eq('乳母 维生素A 推荐量', await ev(`window.__vitaminApp.doseOf('A','lactation')[0]`), '1260 μgRAE');
  await ev(`window.__vitaminApp.setDose('elder-65-74')`);
  eq('老年人 65–74 维生素D 推荐量', await ev(`window.__vitaminApp.doseOf('D','elder-65-74')[0]`), '15 μg');
  ok('老年子档展开 2 个', await ev(`document.querySelectorAll('#subChips .chip').length`), 2);
  await ev(`window.__vitaminApp.setDose('4-6')`);

  console.log('\n[4] PWA 资源与离线缓存');
  const manifest = await (await fetch(BASE + 'manifest.json?v=1.0')).json();
  eq('manifest 名称', manifest.short_name, '维生素速查');
  ok('manifest 含 192/512 图标', manifest.icons.length === 2);
  for (const icon of manifest.icons) {
    const r = await fetch(BASE + icon.src);
    ok('图标可访问 ' + icon.sizes, r.ok && r.headers.get('content-type') === 'image/png');
  }
  const swReady = await ev(`navigator.serviceWorker.register('sw.js?v=1.0').then(()=>navigator.serviceWorker.ready).then(()=>true).catch(()=>false)`);
  ok('Service Worker 注册并激活', swReady);
  const cacheKeys = await ev(`caches.keys()`);
  ok('缓存名为 vitamin-pwa-v1.0', Array.isArray(cacheKeys) && cacheKeys.includes('vitamin-pwa-v1.0'), JSON.stringify(cacheKeys));

  console.log('\n[5] 多视口渲染与截图');
  for (const [w, h, name] of [[1440,1820,'final-all-desktop.png'],[390,844,'final-all-mobile.png'],[1024,900,'final-1024.png'],[700,900,'final-700.png']]) {
    await nav(w, h);
    const m = await ev(`JSON.stringify({iw:innerWidth,sw:document.documentElement.scrollWidth,rows:document.querySelectorAll('#tbody tr').length})`);
    const o = JSON.parse(m);
    ok(`${w}×${h} 无横向溢出 (scrollWidth=${o.sw})`, o.sw <= o.iw + 1, m);
    eq(`${w}×${h} 13 行`, o.rows, 13);
    const shot = await send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false, fromSurface: true});
    fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(shot.data, 'base64'));
  }
  await ev(`window.__vitaminApp.setKeywords('贫血, 麻木')`);
  await ev(`window.__vitaminApp.setDose('preg-mid')`);
  const shot2 = await send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false, fromSurface: true});
  fs.writeFileSync(path.join(SHOT_DIR, 'final-filter-mobile.png'), Buffer.from(shot2.data, 'base64'));

  console.log('\n[6] 运行期错误');
  eq('pageerror / console.error 为 0', errors.length, 0);
  if (errors.length) console.log(errors.join('\n'));

  console.log(`\n结果：PASS=${passed} FAIL=${failed}`);
} catch (e) {
  console.error('自检异常：', e);
  failed++;
} finally {
  if (ws) ws.close();
  chrome.kill();
  server.close();
  process.exit(failed ? 1 : 0);
}
