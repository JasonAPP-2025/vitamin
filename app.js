/* 维生素速查表 · 交互逻辑（PWA v1.0） */
(function () {
  'use strict';

  const D = window.VITAMIN_DATA;
  const VERSION = '1.0';
  const STORE_KEY = 'vitamin-pwa-prefs-v1';
  const SUB_DIGITS = {'₀':'0','₁':'1','₂':'2','₃':'3','₄':'4','₅':'5','₆':'6','₇':'7','₈':'8','₉':'9'};

  const state = {
    kws: [],
    scope: 'symptom',   // symptom | people | all
    logic: 'or',        // or | and
    doseKey: '4-6'
  };
  let deferredInstall = null;
  let toastTimer = null;

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

  function norm(s) {
    return String(s).toLowerCase().replace(/[₀₁₂₃₄₅₆₇₈₉]/g, ch => SUB_DIGITS[ch])
      .replace(/\s+/g,'').replace(/[，,、;；]/g,' ');
  }
  function splitKw(str) {
    return String(str).split(/[,，、\s;；]+/).map(s => s.trim()).filter(Boolean);
  }
  // 生成下标变体，让 b12 / B₁₂ 互认
  function kwVariants(k) {
    const out = [k];
    const sub = k.replace(/[0-9]/g, ch => Object.keys(SUB_DIGITS).find(key => SUB_DIGITS[key] === ch));
    if (sub !== k) out.push(sub);
    return out;
  }
  function hl(text, kws) {
    let s = esc(text);
    if (!kws.length) return s;
    const parts = [];
    kws.forEach(k => kwVariants(k).forEach(v => parts.push(esc(v))));
    const sorted = [...new Set(parts)].sort((a,b) => b.length - a.length);
    const re = new RegExp('(' + sorted.map(k => k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|') + ')','gi');
    return s.replace(re,'<mark>$1</mark>');
  }

  function hayOf(v, sc) {
    const base = [v.name, v.sub, (v.aliases || []).join(' ')];
    const normBase = norm(base.join(' '));
    let body = '';
    if (sc === 'symptom') body = [v.def, v.sym.join(' ')].join(' ');
    else if (sc === 'people') body = [v.people, v.grp.join(' ')].join(' ');
    else body = [v.role, v.def, v.food, v.over, v.people, v.sym.join(' '), v.grp.join(' ')].join(' ');
    return norm(normBase + ' ' + body);
  }
  function hitWords(v) {
    if (!state.kws.length) return [];
    const hay = hayOf(v, state.scope);
    return state.kws.filter(k => hay.includes(norm(k)));
  }
  function matchedVitamins() {
    if (!state.kws.length) return D.VITAMINS.slice();
    const test = state.logic === 'and'
      ? v => state.kws.every(k => hayOf(v, state.scope).includes(norm(k)))
      : v => state.kws.some(k => hayOf(v, state.scope).includes(norm(k)));
    return D.VITAMINS.filter(test);
  }
  function markOf(text, enable) {
    return enable ? hl(text, state.kws) : esc(text);
  }
  const scopeName = () => state.scope === 'symptom' ? '仅症状' : state.scope === 'people' ? '仅人群' : '全部列';

  function render() {
    const rows = matchedVitamins();
    const status = $('statusText');
    const tags = $('kwTags');
    const logicName = state.logic === 'and' ? 'AND（全部命中）' : 'OR（任一匹配）';
    if (!state.kws.length) {
      status.innerHTML = '未输入关键字 · 默认列出 <strong>' + D.VITAMINS.length + '</strong> 种必需维生素（按脂溶 / 水溶顺序）';
      tags.innerHTML = '';
    } else {
      status.innerHTML = '命中 <strong>' + rows.length + '</strong> 种维生素 · 关键词';
      tags.innerHTML = state.kws.map(k => '<span class="kw-tag">' + esc(k) + '</span>').join('') +
        '<span class="result-count"> · ' + scopeName() + ' · ' + logicName + '</span>';
    }

    if (!rows.length) {
      $('tbody').innerHTML = '<tr><td colspan="7" class="empty"><b>没有匹配的维生素</b>试试减少关键词、切换「OR 任一」，或把检索范围改为「全部列」</td></tr>';
    } else {
      $('tbody').innerHTML = rows.map(v => {
        const hit = hitWords(v);
        const hitTag = state.kws.length && hit.length
          ? '<div class="hit"><i>命中：' + esc(hit.join('、')) + '</i></div>' : '';
        const cd = D.doseOf(v.id, state.doseKey) || ['—','—'];
        const dose = '<div class="dose">' +
          '<div class="dose-row"><span class="who">成人 18–29</span><span class="val">' + markOf(v.a, state.scope === 'all') +
          '</span><span class="ul">上限 <b>' + markOf(v.aul, state.scope === 'all') + '</b></span></div>' +
          '<div class="dose-row child"><span class="who">' + esc(D.DOSE_LABEL[state.doseKey]) +
          '</span><span class="val">' + markOf(cd[0], state.scope === 'all') +
          '</span><span class="ul">上限 <b>' + markOf(cd[1], state.scope === 'all') + '</b></span></div>' +
          '</div>';
        return '<tr>' +
          '<td data-l="维生素"><div class="v-name">' + hl(v.name, state.kws) +
          '<span class="sub">' + hl(v.sub, state.kws) + '</span></div>' +
          '<span class="badge ' + (v.cat === 'fat' ? 'fat' : 'water') + '">' +
          (v.cat === 'fat' ? '脂溶性' : '水溶性') + '</span>' + hitTag + '</td>' +
          '<td data-l="作用">' + markOf(v.role, state.scope === 'all') + '</td>' +
          '<td data-l="缺乏表现">' + markOf(v.def, state.scope === 'symptom' || state.scope === 'all') + '</td>' +
          '<td data-l="食物来源">' + markOf(v.food, state.scope === 'all') + '</td>' +
          '<td data-l="过量副作用">' + markOf(v.over, state.scope === 'all') + '</td>' +
          '<td data-l="重点人群">' + markOf(v.people, state.scope === 'people' || state.scope === 'all') + '</td>' +
          '<td data-l="每日用量/最大量">' + dose + '</td>' +
          '</tr>';
      }).join('');
    }

    document.querySelectorAll('#symptomChips .chip,#peopleChips .chip').forEach(el => {
      el.classList.toggle('on', state.kws.includes(el.dataset.k));
    });
    document.querySelectorAll('#scopeSeg b').forEach(el => {
      el.classList.toggle('on', el.dataset.s === state.scope);
    });
    document.querySelectorAll('#logicSeg b').forEach(el => {
      el.classList.toggle('on', el.dataset.l === state.logic);
    });
  }

  function setKws(arr) {
    state.kws = [...new Set(arr.map(s => s.trim()).filter(Boolean))];
    $('kw').value = state.kws.join(', ');
    render();
  }
  function toggleKw(k, kind) {
    const list = state.kws.slice();
    const i = list.indexOf(k);
    if (i >= 0) list.splice(i, 1);
    else {
      list.push(k);
      if (kind === 'symptom' && state.scope === 'people') state.scope = 'symptom';
      if (kind === 'people' && state.scope === 'symptom') state.scope = 'people';
    }
    setKws(list);
  }
  function savePrefs() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        scope: state.scope, logic: state.logic, doseKey: state.doseKey
      }));
    } catch (e) { /* 隐私模式或禁用存储时忽略 */ }
  }
  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      if (['all','symptom','people'].includes(p.scope)) state.scope = p.scope;
      if (['or','and'].includes(p.logic)) state.logic = p.logic;
      if (p.doseKey && D.DOSE_LABEL[p.doseKey]) state.doseKey = p.doseKey;
    } catch (e) { /* 损坏配置直接回落默认值 */ }
  }

  function selectDose(key) {
    if (!D.DOSE_LABEL[key]) return;
    state.doseKey = key;
    const isChild = !!D.AGE_DOSE.A[key];
    document.querySelectorAll('#ageChips .chip').forEach(x => {
      x.classList.toggle('on', isChild && x.dataset.a === key);
    });
    document.querySelectorAll('#specialChips > .chip').forEach(x => {
      const d = x.dataset.d;
      const main = (d === 'preg-mid' && key.startsWith('preg-')) ||
                   (d === 'lactation' && key === 'lactation') ||
                   (d === 'elder-65-74' && key.startsWith('elder-'));
      x.classList.toggle('on', main);
    });
    const sub = $('subChips');
    if (key.startsWith('preg-')) {
      sub.className = 'sub-chips';
      sub.innerHTML = [['preg-early','孕早期'],['preg-mid','孕中期'],['preg-late','孕晚期']]
        .map(([k,t]) => '<span class="chip' + (k === key ? ' on' : '') + '" data-d="' + k + '">' + t + '</span>').join('');
    } else if (key.startsWith('elder-')) {
      sub.className = 'sub-chips elder';
      sub.innerHTML = [['elder-65-74','65–74 岁'],['elder-75+','75 岁以上']]
        .map(([k,t]) => '<span class="chip' + (k === key ? ' on' : '') + '" data-d="' + k + '">' + t + '</span>').join('');
    } else { sub.className = 'sub-chips'; sub.innerHTML = ''; }
    sub.querySelectorAll('.chip').forEach(el => el.onclick = () => selectDose(el.dataset.d));
    $('doseHead').textContent = '推荐量 / UL 上限 · 成人 18–29 岁 / ' + D.DOSE_LABEL[key];
    savePrefs();
    render();
  }

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }
  function csvCell(s) {
    return '"' + String(s == null ? '' : s).replace(/"/g,'""') + '"';
  }
  function exportCsv() {
    const rows = matchedVitamins();
    const head = ['维生素','别名类别','主要作用','缺乏时表现','主要食物来源','过量副作用','重点关注人群',
      '成人18-29推荐量','成人UL上限',D.DOSE_LABEL[state.doseKey] + '推荐量',D.DOSE_LABEL[state.doseKey] + 'UL上限'];
    const lines = [head.map(csvCell).join(',')];
    rows.forEach(v => {
      const cd = D.doseOf(v.id, state.doseKey) || ['—','—'];
      lines.push([v.name + ' ' + v.sub, v.cat === 'fat' ? '脂溶性' : '水溶性',
        v.role, v.def, v.food, v.over, v.people, v.a, v.aul, cd[0], cd[1]].map(csvCell).join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {type:'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '维生素速查表-' + D.DOSE_LABEL[state.doseKey].replace(/[·\s/]/g,'') + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('已导出 ' + rows.length + ' 条记录（UTF-8 CSV）');
  }

  function initChips() {
    $('symptomChips').innerHTML = D.SYMPTOM_CHIPS
      .map(k => '<span class="chip" data-k="' + esc(k) + '">' + esc(k) + '</span>').join('');
    $('peopleChips').innerHTML = D.PEOPLE_CHIPS
      .map(([k,t]) => '<span class="chip people" data-k="' + esc(k) + '">' + esc(t) + '</span>').join('');
    $('symptomChips').querySelectorAll('.chip').forEach(el =>
      el.onclick = () => toggleKw(el.dataset.k, 'symptom'));
    $('peopleChips').querySelectorAll('.chip').forEach(el =>
      el.onclick = () => toggleKw(el.dataset.k, 'people'));
    $('ageChips').querySelectorAll('.chip').forEach(el =>
      el.onclick = () => selectDose(el.dataset.a));
    $('specialChips').querySelectorAll(':scope > .chip').forEach(el => el.onclick = () => {
      const d = el.dataset.d;
      selectDose(d === 'preg-mid' ? 'preg-mid' : d === 'lactation' ? 'lactation' : 'elder-65-74');
    });
  }

  function initInstall() {
    const btn = $('btnInstall');
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    if (standalone) { btn.hidden = true; return; }

    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      deferredInstall = e;
      btn.hidden = false;
    });
    window.addEventListener('appinstalled', () => {
      deferredInstall = null;
      btn.hidden = true;
      toast('已安装到桌面，可离线使用');
    });
    if (isIOS && !deferredInstall) {
      btn.hidden = false;
      btn.onclick = () => toast('在 Safari 中点「分享」→「添加到主屏幕」即可安装');
    }
    btn.addEventListener('click', async () => {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      const res = await deferredInstall.userChoice;
      deferredInstall = null;
      if (res.outcome === 'accepted') btn.hidden = true;
    });
  }

  function initOffline() {
    const pill = $('offlinePill');
    const txt = $('offlineText');
    const update = () => {
      const off = !navigator.onLine;
      pill.classList.toggle('off', off);
      txt.textContent = off ? '离线中 · 缓存可用' : '离线可用 · PWA';
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    update();
  }

  function initSw() {
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js?v=' + VERSION).catch(() => {});
      });
    }
  }

  function init() {
    loadPrefs();
    initChips();
    $('kw').addEventListener('input', e => setKws(splitKw(e.target.value)));
    $('btnClear').addEventListener('click', () => { setKws([]); $('kw').focus(); });
    $('scopeSeg').querySelectorAll('b').forEach(el =>
      el.onclick = () => { state.scope = el.dataset.s; savePrefs(); render(); });
    $('logicSeg').querySelectorAll('b').forEach(el =>
      el.onclick = () => { state.logic = el.dataset.l; savePrefs(); render(); });
    $('btnReset').addEventListener('click', () => {
      state.scope = 'symptom'; state.logic = 'or';
      setKws([]); savePrefs();
      toast('已重置筛选条件');
    });
    $('btnExport').addEventListener('click', exportCsv);
    document.addEventListener('keydown', e => {
      if (e.key === '/' && document.activeElement !== $('kw')) { e.preventDefault(); $('kw').focus(); }
      if (e.key === 'Escape' && document.activeElement === $('kw')) setKws([]);
    });
    selectDose(state.doseKey);
    initInstall();
    initOffline();
    initSw();

    // 无头自检调试入口
    window.__vitaminApp = {
      version: VERSION,
      getState: () => ({...state, kws: state.kws.slice()}),
      setKeywords: s => setKws(splitKw(s)),
      setScope: s => { if (['all','symptom','people'].includes(s)) { state.scope = s; savePrefs(); render(); } },
      setLogic: s => { if (['or','and'].includes(s)) { state.logic = s; savePrefs(); render(); } },
      setDose: selectDose,
      getMatchedIds: () => matchedVitamins().map(v => v.id),
      doseOf: D.doseOf
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
