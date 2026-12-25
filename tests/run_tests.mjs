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

// 升级模拟：测试中可临时替换 /sw.js 的内容，模拟线上发布新版本
let swOverride = null;
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
  if (rel === '/sw.js' && swOverride !== null) {
    res.writeHead(200, {'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store, max-age=0'});
    res.end(swOverride); return;
  }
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
  eq('版本号显示 v1.3', await ev(`document.getElementById('brandVer').textContent.trim()`), 'v1.3');
  ok('新版本横幅默认隐藏', await ev(`document.getElementById('updateBanner').hidden === true`));
  eq('默认列出全部 13 种', await ev(`document.querySelectorAll('#tbody tr').length`), 13);
  ok('默认关键字为空', await ev(`document.getElementById('kw').value === ''`));
  ok('默认检索范围为仅症状', await ev(`window.__vitaminApp.getState().scope === 'symptom'`));
  ok('已移除儿童年龄段/特殊人群快捷选择', await ev(`!document.getElementById('ageChips') && !document.getElementById('specialChips') && !document.getElementById('subChips')`));
  eq('用量列分组为 3 组', await ev(`[...document.querySelectorAll('#tbody tr:first-child .dg-title')].map(e=>e.textContent).join(',')`), '儿童,成人,特殊人群');
  eq('每格展开 14 行（6 儿童 + 4 成人 + 4 特殊）', await ev(`document.querySelectorAll('#tbody tr:first-child .dose-line').length`), 14);
  eq('表头小字同步', await ev(`document.getElementById('doseHead').textContent.trim()`), '推荐量 / UL 上限 · 按年龄与特殊人群');
  eq('展开全部人群标签', await ev(`[...document.querySelectorAll('#tbody tr:first-child .dose-line .who')].map(e=>e.textContent).join('|')`),
    '1–3 岁|4–6 岁|7–8 岁|9–11 岁|12–14 岁|15–17 岁|18–49 岁|50–64 岁|65–74 岁|75 岁以上|孕早期|孕中期|孕晚期|乳母');
  eq('50–64 岁显示未收录', await ev(`document.querySelector('#tbody tr:first-child .dose-line.missing .val').textContent`), '未收录');
  ok('13 行每行都是 14 条剂量明细', await ev(`[...document.querySelectorAll('#tbody tr')].every(tr => tr.querySelectorAll('.dose-line').length === 14)`));
  ok('旧「成人 18–29」标签已清除', await ev(`!document.getElementById('tbody').textContent.includes('18–29')`));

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

  console.log('\n[3] 每日用量全人群展开（中国 DRIs 2023）');
  eq('4–6 岁 维生素A 儿童推荐量', await ev(`window.__vitaminApp.doseOf('A','4-6')[0]`), '男390/女380 μgRAE');
  eq('12–14 岁 维生素A 儿童推荐量', await ev(`window.__vitaminApp.doseOf('A','12-14')[0]`), '男780/女730 μgRAE');
  eq('孕中期 维生素A 推荐量', await ev(`window.__vitaminApp.doseOf('A','preg-mid')[0]`), '730 μgRAE');
  eq('乳母 维生素A 推荐量', await ev(`window.__vitaminApp.doseOf('A','lactation')[0]`), '1260 μgRAE');
  eq('老年人 65–74 维生素D 推荐量', await ev(`window.__vitaminApp.doseOf('D','elder-65-74')[0]`), '15 μg');
  const rowsA = await ev(`(() => { const v = window.VITAMIN_DATA.VITAMINS.find(x=>x.id==='A'); return JSON.stringify(window.__vitaminApp.doseRows(v)); })()`);
  const parsed = JSON.parse(rowsA);
  const flat = parsed.flatMap(g => g.rows);
  const pick = k => flat.find(r => r.key === k);
  eq('18–49 岁取 v.a', pick('18-49').val, '男770/女660 μgRAE');
  eq('18–49 岁取 v.aul', pick('18-49').ul, '3000 μg');
  ok('50–64 岁标记未收录', pick('50-64').missing === true && pick('50-64').val === '未收录');
  eq('65–74 岁取 elder-65-74', pick('65-74').val, '男730/女640 μgRAE');
  eq('75 岁以上取 elder-75+', pick('75+').val, '男710/女600 μgRAE');
  eq('孕早期取 preg-early', pick('preg-early').val, '660 μgRAE');
  eq('全部维生素 50–64 均未收录（不编造）', await ev(`window.VITAMIN_DATA.VITAMINS.every(v => { const r = window.__vitaminApp.doseRows(v).flatMap(g=>g.rows).find(x=>x.key==='50-64'); return r && r.missing === true && r.val === '未收录'; })`), true);
  // CSV 导出（拦截下载，读取 Blob 内容）
  const csv = await ev(`(async () => {
    const origClick = HTMLAnchorElement.prototype.click;
    const origCreate = URL.createObjectURL;
    let blobObj = null, name = '';
    URL.createObjectURL = b => { blobObj = b; return 'blob:test'; };
    HTMLAnchorElement.prototype.click = function () { name = this.download; };
    document.getElementById('btnExport').click();
    await new Promise(r => setTimeout(r, 50));
    const text = blobObj ? await blobObj.text() : '';
    URL.createObjectURL = origCreate; HTMLAnchorElement.prototype.click = origClick;
    return JSON.stringify({ name, head: text.split('\\r\\n')[0], rowA: text.split('\\r\\n')[1] || '' });
  })()`);
  const c = JSON.parse(csv);
  eq('CSV 文件名', c.name, '维生素速查表.csv');
  ok('CSV 表头含全部人群明细列', c.head.includes('每日用量明细（全部人群）'), c.head);
  ok('CSV A 行含儿童/成人/特殊人群与未收录', c.rowA.includes('儿童：1–3 岁 男340/女330 μgRAE（UL 700 μg）') && c.rowA.includes('18–49 岁 男770/女660 μgRAE（UL 3000 μg）') && c.rowA.includes('50–64 岁 未收录') && c.rowA.includes('乳母 1260 μgRAE（UL 3000 μg）'), c.rowA.slice(-260));

  console.log('\n[4] PWA 资源与离线缓存');
  const manifest = await (await fetch(BASE + 'manifest.json?v=1.3')).json();
  eq('manifest 名称', manifest.short_name, '维生素速查');
  ok('manifest 含 192/512 图标', manifest.icons.length === 2);
  for (const icon of manifest.icons) {
    const r = await fetch(BASE + icon.src);
    ok('图标可访问 ' + icon.sizes, r.ok && r.headers.get('content-type') === 'image/png');
  }
  const swReady = await ev(`navigator.serviceWorker.register('sw.js?v=1.3', {updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).then(()=>true).catch(()=>false)`);
  ok('Service Worker 注册并激活', swReady);
  await new Promise(r => setTimeout(r, 600));
  const cacheKeys = await ev(`caches.keys()`);
  ok('缓存名为 vitamin-pwa-v1.3', Array.isArray(cacheKeys) && cacheKeys.includes('vitamin-pwa-v1.3'), JSON.stringify(cacheKeys));

  console.log('\n[5] 回到前台检查更新 + 横幅：点击才刷新');
  const swOrig = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const swNext = swOrig.replace(/vitamin-pwa-v1\.3/g, 'vitamin-pwa-v1.4').replace(/v=1\.3/g, 'v=1.4').replace('版本 v1.3', '版本 v1.4');
  await ev(`window.__upgradeMarker = 'alive'`);
  swOverride = swNext;
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  let st = null;
  for (let i = 0; i < 60; i++) {
    st = JSON.parse(await ev(`JSON.stringify(window.__vitaminApp.updater.state())`));
    if (st.banner && st.waiting) break;
    await new Promise(r => setTimeout(r, 150));
  }
  ok('回到前台后自动发现新版本并弹出横幅', !!(st && st.banner), JSON.stringify(st));
  ok('新版本处于等待状态（未自动激活）', !!(st && st.waiting), JSON.stringify(st));
  eq('横幅文案', await ev(`document.querySelector('#updateBanner .ub-text strong').textContent`), '发现新版本');
  eq('未自动刷新页面', await ev(`window.__upgradeMarker`), 'alive');
  // 点「立即更新」→ 新 SW 激活 → 页面 reload（swOverride 保持 v1.4，模拟线上已发布新版本）
  await ev(`document.querySelector('#updateBanner .ub-action').click()`);
  let reloaded = false;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 150));
    const vm = await ev(`typeof window.__upgradeMarker`).catch(() => 'error');
    if (vm === 'undefined') { reloaded = true; break; }
  }
  ok('点击立即更新后新 SW 激活并刷新页面', reloaded);
  await new Promise(r => setTimeout(r, 500));
  const cacheKeys2 = await ev(`caches.keys()`);
  ok('刷新后新缓存 vitamin-pwa-v1.4 生效', Array.isArray(cacheKeys2) && cacheKeys2.includes('vitamin-pwa-v1.4') && !cacheKeys2.includes('vitamin-pwa-v1.3'), JSON.stringify(cacheKeys2));
  ok('刷新后横幅隐藏', await ev(`document.getElementById('updateBanner').hidden === true`));
  // 再次回到前台（无更新）：不弹横幅
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  await new Promise(r => setTimeout(r, 800));
  ok('无新版本时回到前台不弹横幅', await ev(`document.getElementById('updateBanner').hidden === true`));

  console.log('\n[6] 多视口渲染与截图');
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
  const shot2 = await send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false, fromSurface: true});
  fs.writeFileSync(path.join(SHOT_DIR, 'final-filter-mobile.png'), Buffer.from(shot2.data, 'base64'));

  console.log('\n[7] 运行期错误');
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
