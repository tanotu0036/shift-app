// ============================================================
//  保育園 シフト管理アプリ — フロントエンド（フェーズ1）
//  ・ログイン（園 → 名前 → PIN）
//  ・シフト希望の提出（職員）／代理入力（作成者）
//  ・希望一覧・書き出し／職員管理／月設定／勤務パターン（作成者）
// ============================================================

const LOGIN_GARDENS = ['西新', '原', 'たの津', 'ちくし野'];
function newLogin() { return { garden: '', needGate: false, list: null, staff: null, busy: false, error: '' }; }

const S = {
  token: localStorage.getItem('shift_token') || '',
  boot: null,          // getBootstrap の結果
  garden: localStorage.getItem('shift_garden') || '',
  nav: 'request',
  loading: false,
  // ログイン
  login: newLogin(),
  // 希望提出
  req: { month: '', staffId: '', data: null, entries: {}, comment: '', dirty: false, busy: false },
  // 希望一覧
  ov: { month: '', data: null },
  // シート（モーダル）
  sheet: null,
};

const WD = ['日', '月', '火', '水', '木', '金', '土'];
const STATE_BADGE = { '準備中': 'b-prep', '希望受付中': 'b-open', '作成中': 'b-make', '確定': 'b-done' };
// 月の状態の表示名（保存する値は「確定」のまま）
const stateLabel = s => s === '確定' ? '確定・公開' : s;

// ---------- ユーティリティ ----------
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function $(sel) { return document.querySelector(sel); }
function isCreator() { const r = S.boot && S.boot.me.権限; return r === '作成者' || r === '管理者'; }
function ymLabel(ym) { if (!ym) return ''; const [y, m] = ym.split('-'); return `${y}年${Number(m)}月`; }
function daysIn(ym) { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); }
function dateStr(ym, d) { return ym + '-' + String(d).padStart(2, '0'); }
function weekday(ds) { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d).getDay(); }
function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function fmtMD(ds) { if (!ds) return ''; const [, m, d] = ds.split('-').map(Number); return `${m}/${d}`; }

let toastTimer = null;
function toast(msg) {
  let el = $('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2600);
}

function handleError(e) {
  console.error(e);
  if (e.code === 'AUTH' || e.code === 'PIN') { doLocalLogout(); toast(e.message); return; }
  toast(e.message || 'エラーが発生しました');
}

// 希望の種別 → 表示
function reqMark(r) {
  if (!r) return null;
  switch (r.種別) {
    case '休み希望': return { cls: 'm-off', tcls: 'c-off', text: '×', full: '休み希望' };
    case '有給希望': return { cls: 'm-paid', tcls: 'c-paid', text: '有', full: '有給希望' };
    case '番希望':   return { cls: 'm-pat', tcls: 'c-pat', text: r.値, full: /番$/.test(r.値) ? r.値 + '希望' : r.値 + '番希望' };
    case '時間希望': return { cls: 'm-time', tcls: 'c-time', text: r.値 || '時間', full: '時間希望：' + r.値 };
    case '午前半休希望': return { cls: 'm-half', tcls: 'c-half', text: '前半', full: '午前半休' };
    case '午後半休希望': return { cls: 'm-half', tcls: 'c-half', text: '後半', full: '午後半休' };
    case '夏季休暇希望': return { cls: 'm-sp', tcls: 'c-sp', text: '夏季', full: '夏季休暇' };
  }
  return null;
}
// Excelに貼り付けるときの値
function reqExcel(r) {
  if (!r) return '';
  if (r.種別 === '休み希望') return '×';
  if (r.種別 === '有給希望') return '有';
  if (r.種別 === '午前半休希望') return '前半';
  if (r.種別 === '午後半休希望') return '後半';
  if (r.種別 === '夏季休暇希望') return '夏季';
  return r.値 || '';
}

// ============================================================
//  起動
// ============================================================
async function start() {
  if (!S.token) { render(); return; }
  await loadBoot();
}

async function loadBoot() {
  S.loading = true; render();
  try {
    S.boot = await BootAPI.get(S.garden || undefined);
    S.garden = S.boot.garden;
    localStorage.setItem('shift_garden', S.garden);
    S.loading = false;
    if (isCreator()) { try { await ensureMonths(); } catch (e) { console.warn(e); } }
    pickDefaultMonth();
    // 最初のページ：作成者はシフト表、職員は希望提出
    if (!S.navInit) { S.navInit = true; S.nav = isCreator() ? 'shift' : 'request'; }
    if (!isCreator()) S.nav = S.nav === 'settings' ? 'settings' : 'request';
    if (S.nav === 'request') { await loadRequests(); if (isCreator()) await loadOverview(); }
    else if (S.nav === 'overview') await loadOverview();
    else if (S.nav === 'shift') await loadShift();
    else if (S.nav === 'rules') loadRulesPage();
    else render();
  } catch (e) {
    S.loading = false;
    handleError(e);
    render();
  }
}

function pickDefaultMonth() {
  const months = S.boot.months;
  const open = months.filter(m => m.状態 === '希望受付中').sort((a, b) => a.年月 < b.年月 ? -1 : 1);
  const lastDone = months.filter(m => m.状態 === '確定').map(m => m.年月).sort().pop();
  const def = (open[0] || months[0] || {}).年月 || '';
  // 希望提出のページ：受付中の月がなければ、確定・公開のいちばん新しい月
  const reqOk = ym => months.some(m => m.年月 === ym && (m.状態 === '希望受付中' || m.状態 === '作成中' || m.年月 === lastDone));
  const making = months.filter(m => m.状態 === '作成中').map(m => m.年月).sort().pop();
  if (!reqOk(S.req.month)) S.req.month = (open[0] || {}).年月 || making || lastDone || '';
  if (!months.some(m => m.年月 === S.ov.month)) S.ov.month = def;
}

// ============================================================
//  ログイン
// ============================================================
// 園をえらぶ → （はじめての端末は）園のパスワード → 名前の一覧
async function loginPickGarden(g) {
  const L = S.login = Object.assign(newLogin(), { garden: g, needGate: !getGate(g) });
  render();
  if (L.needGate) { focusSoon('#gatePass'); return; }
  try {
    const d = await AuthAPI.loginList(g);
    if (S.login !== L) return;   // 読み込み中に戻った・ほかの園をえらんだ
    L.list = d.staff;
  } catch (e) {
    if (S.login !== L) return;
    loginFailed(e);
  }
  render();
}
async function submitGate() {
  const L = S.login, pass = $('#gatePass').value.trim();
  if (L.busy) return;
  if (!pass) { L.error = '園のパスワードを入力してください'; render(); focusSoon('#gatePass'); return; }
  L.busy = true; L.error = ''; render();
  try {
    const d = await AuthAPI.openGate(L.garden, pass);
    setGate(L.garden, d.gate);
    if (S.login === L) await loginPickGarden(L.garden);
  } catch (e) {
    if (S.login !== L) return;
    L.busy = false; L.error = e.message; render(); focusSoon('#gatePass');
  }
}
// 園のパスワードが変わったときは、入れ直してもらう
function loginFailed(e) {
  const L = S.login;
  L.busy = false; L.error = e.message;
  if (e.code === 'GATE') { setGate(L.garden, ''); L.needGate = true; L.staff = null; L.list = null; }
}
function focusSoon(sel) { setTimeout(() => { const el = $(sel); if (el) el.focus(); }, 50); }
function loginPickStaff(id) {
  S.login.staff = S.login.list.find(s => s.id === id); S.login.error = ''; render();
  focusSoon('#pin');
}
function loginBack() {
  if (S.login.staff) { S.login.staff = null; S.login.error = ''; } else S.login = newLogin();
  render();
}

async function doLogin() {
  const pin = ($('#pin') || {}).value || '';
  if (!/^\d{4,8}$/.test(pin)) { S.login.error = 'パスワードは4〜8桁の数字です'; render(); return; }
  S.login.busy = true; S.login.error = ''; render();
  try {
    const res = await AuthAPI.login(S.login.garden, S.login.staff.id, pin);
    S.token = res.token;
    localStorage.setItem('shift_token', res.token);
    S.garden = res.me.園;
    S.login = newLogin();
    S.navInit = false;
    // 初期パスワードのままなら、自分のパスワードを決めるまで先へ進めない（サーバー側でも止めている）
    if (res.mustChange) { S.sheet = { type: 'pin', first: true, lock: true, old: pin }; render(); return; }
    await loadBoot();
  } catch (e) {
    loginFailed(e); render();
  }
}

function doLocalLogout() {
  S.token = ''; S.boot = null;
  localStorage.removeItem('shift_token');
  S.req = { month: '', staffId: '', data: null, entries: {}, comment: '', dirty: false, busy: false };
  S.ov = { month: '', data: null };
  S.sheet = null;
  S.login = newLogin();
  render();
}

async function doLogout() {
  if (!confirm('ログアウトしますか？')) return;
  try { await AuthAPI.logout(); } catch (_) {}
  doLocalLogout();
}

// ============================================================
//  ナビゲーション
// ============================================================
function go(nav) {
  S.staffSel = null; S.staffOrder = null;   // 職員の「選んで削除」「並べ替え」は画面を移ったら終わる
  if (S.nav === 'request' && S.req.dirty && nav !== 'request') {
    if (!confirm('提出していない変更があります。移動すると変更は消えます。よろしいですか？')) return;
    S.req.dirty = false;
  }
  if (S.nav === 'shift' && SH.dirty && nav !== 'shift') {
    if (!confirm('保存していないシフトの変更があります。移動すると変更は消えます。よろしいですか？')) return;
    SH.dirty = false;
  }
  if (S.nav === 'rules' && RP.dirty && nav !== 'rules') {
    if (!confirm('保存していないルールの変更があります。移動すると変更は消えます。よろしいですか？')) return;
    RP.dirty = false;
  }
  S.nav = nav;
  if (nav === 'request') { loadRequests(); if (isCreator()) loadOverview(); }
  else if (nav === 'overview') loadOverview();
  else if (nav === 'shift') { SH.kind = ''; loadShift(); }
  else if (nav === 'rules') loadRulesPage();
  else render();
}

async function switchGarden(g) {
  if ((S.req.dirty || SH.dirty) && !confirm('保存していない変更があります。園を切り替えますか？')) { render(); return; }
  S.garden = g; S.req.staffId = ''; S.req.dirty = false; SH.dirty = false; SH.kind = '';
  S.req.month = ''; S.ov.month = ''; SH.month = '';
  await loadBoot();
}

// ============================================================
//  描画
// ============================================================
function render() {
  const app = $('#app');
  if (!S.token || (S.sheet && S.sheet.first)) { app.classList.remove('in'); app.innerHTML = loginHTML(); return; }
  if (!S.boot) { app.innerHTML = hdrHTML('読み込み中') + `<div class="main"><div class="loading"><i class="ti ti-loader-2"></i>読み込み中…</div></div>`; return; }

  let body = '';
  switch (S.nav) {
    case 'request':  body = requestHTML() + (isCreator() ? `<div class="page-narrow">${ovStatusHTML()}</div>` : ''); break;
    case 'overview': body = overviewHTML(); break;
    case 'staff':    body = staffHTML(); break;
    case 'settings': body = settingsHTML(); break;
    case 'shift':    body = shiftHTML(); break;
    case 'rules':    body = rulesPageHTML(); break;
    case 'months':   body = monthsHTML(); break;
    case 'reqopen':  body = reqOpenHTML(); break;
  }
  const titles = { request: 'シフト希望', overview: '希望一覧', staff: '職員', settings: '設定', shift: 'シフト表', rules: 'シフト作成ルール', months: '月の設定', reqopen: '希望受付開始' };
  app.classList.toggle('wide', S.nav === 'shift' || S.nav === 'rules');
  app.classList.add('in');
  app.classList.toggle('no-nav', !isCreator());   // 職員は希望を出すだけなので、下のタブは出さない
  // 描き直してもスクロール位置が戻らないように保存しておく
  const prev = $('#main');
  const keep = prev && prev.dataset.nav === S.nav ? prev.scrollTop : 0;
  const tbl = $('.tbl-wrap');
  const keepTbl = tbl ? [tbl.scrollLeft, tbl.scrollTop] : null;
  app.innerHTML = hdrHTML(titles[S.nav]) + `<div class="main" id="main" data-nav="${S.nav}">${body}</div>` + navHTML() + sheetHTML();
  $('#main').scrollTop = keep;
  const tbl2 = $('.tbl-wrap');
  if (tbl2 && keepTbl) { tbl2.scrollLeft = keepTbl[0]; tbl2.scrollTop = keepTbl[1]; }
}

function hdrHTML(title) {
  const gardens = S.boot ? S.boot.gardens : [];
  const gsel = gardens.length > 1
    ? `<select onchange="switchGarden(this.value)">${gardens.map(g => `<option ${g === S.garden ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>`
    : (S.garden ? `<span style="font-size:12px;opacity:.9">${esc(S.garden)}</span>` : '');
  const mock = USE_MOCK ? '<span class="mock-badge">テスト</span>' : '';
  // 職員（タブなし）：右上に「色・設定」ボタン。設定画面では「戻る」
  const staffBtn = S.boot && !isCreator()
    ? (S.nav === 'settings'
      ? `<button class="hdr-btn" onclick="go('request')"><i class="ti ti-arrow-left"></i>戻る</button>`
      : `<button class="hdr-btn" onclick="go('settings')"><i class="ti ti-palette"></i>色・設定</button>`)
    : '';
  return `<div class="hdr"><div class="hdr-title"><i class="ti ti-calendar-time"></i><span>${esc(title)}</span>${mock}</div>${gsel}${staffBtn}</div>`;
}

function navHTML() {
  if (!isCreator()) return '';
  // 上：シフトづくり（希望受付開始→希望提出→シフト表）、下：設定（月の設定・職員・ルール・設定）
  const work = [['reqopen', 'ti-calendar-plus', '希望受付開始'], ['request', 'ti-calendar-heart', '希望提出'], ['shift', 'ti-calendar-stats', 'シフト表']];
  const cfg = [['months', 'ti-calendar-cog', '月の設定'], ['staff', 'ti-users', '職員'], ['rules', 'ti-adjustments', 'ルール'], ['settings', 'ti-settings', '設定']];
  const btn = ([k, ic, l], cls) => `<button class="nav-btn ${cls} ${S.nav === k ? 'active' : ''}" onclick="go('${k}')"><i class="ti ${ic}"></i>${l}</button>`;
  return `<div class="bottom-nav">${work.map(x => btn(x, '')).join('')}<div class="nav-sep"><span><i class="ti ti-settings-2"></i>設定</span></div>${cfg.map(x => btn(x, 'nav-cfg')).join('')}</div>`;
}

// ---------- ログイン画面 ----------
function loginHTML() {
  const L = S.login;
  const mock = USE_MOCK ? `<div class="alert alert-info"><i class="ti ti-flask"></i><div>テストモードです（データはこの端末の中だけ）。<br>園のパスワードは何を入れても進めます。<br>たの津「テスト管理者」パスワード 1111 ／「職員A」パスワード 2222</div></div>` : '';
  let inner;
  const err = L.error ? `<div class="alert alert-err" style="margin:0 0 10px"><i class="ti ti-alert-circle"></i>${esc(L.error)}</div>` : '';
  const back = `<button class="btn btn-ghost btn-sm" onclick="loginBack()"><i class="ti ti-chevron-left"></i>${esc(L.garden)}</button>`;
  if (S.sheet && S.sheet.first) {
    inner = `<div class="card card-pad">${pinSheetHTML()}</div>`;
  } else if (!L.garden) {
    inner = `<div class="section-title"><i class="ti ti-building"></i>園をえらんでください</div>
      <div class="name-list">${LOGIN_GARDENS.map(g => `<button class="name-btn" onclick="loginPickGarden('${esc(g)}')">${esc(g)}</button>`).join('')}</div>`;
  } else if (L.needGate) {
    inner = `${back}
      <div class="card card-pad" style="margin:14px 0 0">
        <div class="field"><label for="gatePass">${esc(L.garden)}のパスワード</label>
          <div class="muted" style="margin:-2px 0 6px;font-size:12px">園で決めたパスワードです。この端末では、次からは聞かれません。</div>
          <input id="gatePass" class="input" type="password" autocomplete="off" onkeydown="if(event.key==='Enter')submitGate()"></div>
        ${err}
        <button class="btn btn-primary btn-block" onclick="submitGate()" ${L.busy ? 'disabled' : ''}>${L.busy ? '確認中…' : '進む'}</button>
      </div>`;
  } else if (!L.list) {
    inner = `${back}<div style="margin-top:14px">${err || '<div class="loading"><i class="ti ti-loader-2"></i>読み込み中…</div>'}</div>`;
  } else if (!L.staff) {
    const list = L.list;
    inner = `${back}
      <div class="section-title" style="margin-top:14px"><i class="ti ti-user"></i>名前をえらんでください</div>
      ${list.length ? `<div class="name-list">${list.map(s => `<button class="name-btn" onclick="loginPickStaff('${esc(s.id)}')">${esc(s.職員名)}</button>`).join('')}</div>`
        : `<div class="empty">この園の職員はまだ登録されていません</div>`}`;
  } else {
    inner = `${back}
      <div class="card card-pad" style="margin:14px 0 0">
        <div style="font-size:16px;font-weight:700;margin-bottom:12px">${esc(L.staff.職員名)} さん</div>
        <div class="field"><label>パスワード（4〜8桁の数字）</label>
          <div class="muted" style="margin:-2px 0 6px;font-size:12px">※はじめての人は、主任・園長から受け取った初期パスワードを入れてください。</div>
          <input id="pin" class="input pin-input" type="password" inputmode="numeric" autocomplete="current-password" maxlength="8"
            onkeydown="if(event.key==='Enter')doLogin()"></div>
        ${err}
        <button class="btn btn-primary btn-block" onclick="doLogin()" ${L.busy ? 'disabled' : ''}>${L.busy ? 'ログイン中…' : 'ログイン'}</button>
        <div class="muted" style="margin-top:10px">パスワードを忘れたときは、主任・園長にリセットしてもらってください。</div>
      </div>`;
  }
  return `<div class="main"><div class="login-wrap page-narrow">
    <div class="login-logo"><i class="ti ti-calendar-time"></i><h1>シフト希望</h1></div>
    ${mock}${inner}</div></div>`;
}

// ============================================================
//  シフト希望（提出）
// ============================================================
async function loadRequests() {
  const R = S.req;
  R.data = null; render();
  if (!R.month) { render(); return; }
  try {
    const d = await RequestAPI.get(R.month, R.staffId || undefined);
    R.data = d;
    R.entries = {};
    d.requests.forEach(r => R.entries[r.日付] = { 種別: r.種別, 値: r.値 });
    R.comment = d.comment;
    R.dirty = false;
  } catch (e) { handleError(e); }
  render();
}

function reqPickMonth(ym) {
  if (S.req.dirty && !confirm('提出していない変更があります。月を切り替えますか？')) return;
  S.req.month = ym; S.req.dirty = false; loadRequests();
}
function reqPickStaff(id) {
  if (S.req.dirty && !confirm('提出していない変更があります。切り替えますか？')) { render(); return; }
  S.req.staffId = id; S.req.dirty = false; loadRequests();
}

function requestHTML() {
  const R = S.req;
  const months = S.boot.months;
  if (!months.length) {
    return `<div class="page-narrow"><div class="empty"><i class="ti ti-calendar-off" style="font-size:32px"></i><br>受付中の月はまだありません。<br>${isCreator() ? '左のメニューの「希望受付開始」で受付を始めてください。' : '受付が始まるまでお待ちください。'}</div></div>`;
  }
  // 出す月：希望受付中・作成中の月 ＋ 確定・公開のいちばん新しい月（自分のシフトを見る用）＋ いま選んでいる月（代理入力で開いたときなど）
  const lastDone = months.filter(m => m.状態 === '確定').map(m => m.年月).sort().pop();
  const shown = months.filter(m => m.状態 === '希望受付中' || m.状態 === '作成中' || m.年月 === lastDone || m.年月 === R.month);
  if (!shown.length) return `<div class="page-narrow"><div class="empty"><i class="ti ti-calendar-off" style="font-size:32px"></i><br>いま希望を受け付けている月はありません。${isCreator() ? '<br>左のメニューの「希望受付開始」で受付を始めてください。' : ''}</div></div>`;
  const monthChips = shown.slice().sort((a, b) => a.年月 < b.年月 ? -1 : 1).map(m =>
    `<button class="chip ${m.年月 === R.month ? 'on' : ''}" onclick="reqPickMonth('${m.年月}')">${ymLabel(m.年月)} <span class="badge ${STATE_BADGE[m.状態] || 'b-prep'}">${esc(stateLabel(m.状態))}</span></button>`).join('');

  const proxy = isCreator() ? `<div class="field" style="margin:8px 0 0"><label>だれの希望を入力しますか</label>
    <select class="input" onchange="reqPickStaff(this.value)">
      <option value="">自分（${esc(S.boot.me.職員名)}）</option>
      ${(S.boot.staff || []).filter(s => s.id !== S.boot.me.id).map(s => `<option value="${esc(s.id)}" ${s.id === R.staffId ? 'selected' : ''}>${esc(s.職員名)}（代理入力）</option>`).join('')}
    </select></div>` : '';

  let body;
  if (!R.month) body = `<div class="empty">上の月を選んでください</div>`;
  else if (!R.data) body = `<div class="loading"><i class="ti ti-loader-2"></i>読み込み中…</div>`;
  else body = requestBodyHTML();

  return `<div class="page-narrow">
    <div class="section"><div class="chips">${monthChips}</div>${proxy}</div>
    ${body}</div>`;
}

function requestBodyHTML() {
  const R = S.req, d = R.data, ym = R.month;
  const m = d.month || {};
  const hol = {}; (d.holidays || []).forEach(h => hol[h.日付] = h.名称);
  const editable = d.editable;
  const isProxy = R.staffId && R.staffId !== S.boot.me.id;

  let info = '';
  // 作成者には入力できても、職員はまだ入力できない月であることを知らせる
  if (isCreator() && m.状態 !== '希望受付中') info += `<div class="alert alert-warn"><i class="ti ti-info-circle"></i><div>この月は「${esc(m.状態 || '準備中')}」なので、<b>職員は希望を入力できません</b>。職員に入力してもらうときは、設定タブの「月の設定」で状態を「希望受付中」にしてください。</div></div>`;
  if (isProxy) info += `<div class="alert alert-warn"><i class="ti ti-user-edit"></i><div><b>${esc(d.staff.職員名)}</b> さんの希望を代理入力しています。</div></div>`;
  if (!editable) {
    const why = !m.状態 || m.状態 === '準備中'
      ? 'この月は、まだ希望の受付が始まっていません。受付が始まると入力できます。'
      : m.状態 === '希望受付中' ? '締切を過ぎたため、希望の変更はできません。変更したいときは主任・園長に相談してください。'
      : `この月は「${esc(stateLabel(m.状態))}」のため、希望の変更はできません。変更したいときは主任・園長に相談してください。`;
    info += `<div class="alert alert-warn"><i class="ti ti-lock"></i><div>${why}</div></div>`;
  } else if (m.希望締切) {
    info += `<div class="alert alert-info"><i class="ti ti-clock"></i><div>締切：<b>${fmtMD(m.希望締切)}（${WD[weekday(m.希望締切)]}）</b>まで</div></div>`;
  }
  const fixed = {}; (d.shifts || []).forEach(x => fixed[x.日付] = x);
  if (d.shifts && d.shifts.length) info = `<div class="alert alert-info" style="background:var(--gr-l);color:var(--gr2)"><i class="ti ti-calendar-check"></i><div>この月のシフトが確定しました。カレンダーの大きな記号が確定したシフトです。</div></div>` + info;
  if (d.submittedAt) info += `<div class="muted" style="padding:0 12px 6px">最終提出：${fmtDateTime(d.submittedAt)}${R.dirty ? '　<b style="color:var(--rd)">● 未提出の変更あり</b>' : ''}</div>`;
  else if (R.dirty) info += `<div class="muted" style="padding:0 12px 6px"><b style="color:var(--rd)">● まだ提出していません</b></div>`;

  // カレンダー
  const first = weekday(dateStr(ym, 1));
  const ws = weekStart();
  const evs = d.events || {};
  let cells = [0, 1, 2, 3, 4, 5, 6].map(k => (k + ws) % 7).map(i => `<div class="cal-h ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}" data-wd="${i}">${WD[i]}</div>`).join('');
  for (let i = 0; i < (first - ws + 7) % 7; i++) cells += `<div class="cal-d blank"></div>`;
  const n = daysIn(ym);
  for (let day = 1; day <= n; day++) {
    const ds = dateStr(ym, day), wd = weekday(ds);
    const e = R.entries[ds];
    const mk = reqMark(e);
    const cls = ['cal-d', wd === 0 ? 'sun off' : '', wd === 6 ? 'sat' : '', hol[ds] ? 'hol off' : '', editable ? '' : 'ro'].join(' ');
    cells += `<div class="${cls}" ${editable ? `onclick="openDaySheet('${ds}')"` : ''}>
      <div class="cal-n">${day}</div>
      ${hol[ds] ? `<div class="cal-hol">${esc(hol[ds])}</div>` : ''}
      ${evs[ds] ? `<div class="cal-ev">${String(evs[ds]).split('\n').filter(Boolean).map(esc).join('<br>')}</div>` : ''}
      ${fixed[ds] ? `<div class="fixed-shift">${esc(fixed[ds].記号)}${Number(fixed[ds].調整) ? (Number(fixed[ds].調整) > 0 ? '+' : '') + Number(fixed[ds].調整) : ''}</div>` : ''}
      ${mk ? `<div class="mark ${mk.cls}" title="${esc(mk.full)}">${esc(mk.text)}</div>` : ''}
    </div>`;
  }

  // 縦長（1日1行で、その場でボタンを押す）
  const opts = wishOpts();
  let list = '';
  for (let day = 1; day <= n; day++) {
    const ds = dateStr(ym, day), wd = weekday(ds), e = R.entries[ds];
    const closed = wd === 0 || !!hol[ds];
    const lab = `<div class="ld-date ${wd === 0 || hol[ds] ? 'sun' : wd === 6 ? 'sat' : ''}"><b>${day}</b><small>${WD[wd]}</small></div>`;
    const evl = evs[ds] ? `<div class="ld-ev">${String(evs[ds]).split('\n').filter(Boolean).map(esc).join('・')}</div>` : '';
    const fx = fixed[ds] ? `<span class="fixed-shift">${esc(fixed[ds].記号)}</span>` : '';
    if (closed && !e) { list += `<div class="ld-row closed">${evl}${lab}<div class="ld-closed">休園日${hol[ds] ? '（' + esc(hol[ds]) + '）' : ''}${fx}</div></div>`; continue; }
    const legacy = e && !opts.some(o => wishIs(e, o)) ? reqMark(e) : null;
    const btns = opts.map(o => {
      const on = wishIs(e, o);
      return `<button class="ld-opt ${on ? 'on ' + o.cls : ''}" ${editable ? `onclick="reqTap('${ds}','${o.k}')"` : 'disabled'}>${o.short}</button>`;
    }).join('');
    list += `<div class="ld-row ${e ? 'chosen' : ''}">${evl}${lab}<div class="ld-opts">${btns}</div>${legacy ? `<div class="ld-legacy">${fx}<span class="mark ${legacy.cls}">${esc(legacy.text)}</span> ${esc(legacy.full)}</div>` : fx ? `<div class="ld-legacy">確定：${fx}</div>` : ''}</div>`;
  }
  const listView = reqView() === 'list';

  const vals = Object.values(R.entries);
  const offN = vals.filter(v => v.種別 === '休み希望').length;
  const paidN = vals.filter(v => v.種別 === '有給希望').length;
  const halfN = vals.filter(v => v.種別 === '午前半休希望' || v.種別 === '午後半休希望').length;
  const spN = vals.filter(v => v.種別 === '夏季休暇希望').length;

  return `${info}
    <div class="summary">
      <div class="sum-box"><div class="sum-n" style="color:var(--rd)">${offN}</div><div class="sum-l">休み希望</div></div>
      <div class="sum-box"><div class="sum-n sum-paid" style="color:var(--gr2)">${paidN}</div><div class="sum-l">有給希望</div></div>
      <div class="sum-box"><div class="sum-n" style="color:var(--bl)">${halfN}</div><div class="sum-l">半休</div></div>
      ${spN ? `<div class="sum-box"><div class="sum-n" style="color:#9A4F2C">${spN}</div><div class="sum-l">夏季休暇</div></div>` : ''}
      ${m.公休数 ? `<div class="sum-box"><div class="sum-n">${esc(m.公休数)}</div><div class="sum-l">今月の公休数</div></div>` : ''}
    </div>
    <div class="cal-bar"><span class="seg ws-seg">${[['cal', 'カレンダー'], ['list', '縦長']].map(([v, l]) => `<button class="chip ${reqView() === v ? 'on' : ''}" onclick="setReqView('${v}')">${l}</button>`).join('')}</span>
      ${listView ? '' : `<span class="seg ws-seg">${[[0, '日曜'], [1, '月曜']].map(([v, l]) => `<button class="chip ${weekStart() === v ? 'on' : ''}" onclick="setWeekStart(${v})">${l}はじまり</button>`).join('')}</span>`}</div>
    ${editable ? `<div class="muted" style="padding:0 12px 6px">${listView ? 'ボタンを押すと希望が入ります。もう一度押すと取り消します。' : '日付をタップして希望を入れてください。'}</div>` : ''}
    ${listView ? `<div class="ld-list">${list}</div>` : `<div class="cal">${cells}</div>`}
    <div class="legend" ${listView ? 'style="display:none"' : ''}>
      <span><span class="mark m-off">×</span>休み希望</span><span><span class="mark m-paid">有</span>有給希望</span><span><span class="mark m-half">前半</span>午前半休</span><span><span class="mark m-half">後半</span>午後半休</span><span><span class="mark m-sp">夏季</span>夏季休暇</span>
    </div>
    <div class="section"><div class="section-title"><i class="ti ti-message"></i>希望・連絡（自由記入）</div>
      <textarea class="input" id="comment" placeholder="例：全て1番希望です／25日は早退させてください／6連勤は避けてほしいです"
        ${editable ? '' : 'disabled'} oninput="S.req.comment=this.value;markDirty()">${esc(R.comment)}</textarea>
    </div>
    ${editable ? `<div class="submit-bar"><button class="btn btn-primary btn-block" id="submitBtn" onclick="submitRequests()" ${R.busy ? 'disabled' : ''}>
      <i class="ti ti-send"></i>${R.busy ? '送信中…' : (d.submittedAt ? '更新して提出する' : '提出する')}</button></div>` : ''}`;
}

function markDirty() {
  if (S.req.dirty) return;
  S.req.dirty = true;
  // 入力中のテキストエリアのフォーカスを保つため、全体は描き直さない
  const btn = $('#submitBtn');
  if (btn) btn.innerHTML = '<i class="ti ti-send"></i>提出する';
}

// ---------- 日付タップのシート ----------
function openDaySheet(ds) {
  const e = S.req.entries[ds] || null;
  S.sheet = { type: 'day', ds, 種別: e ? e.種別 : '', 値: e ? e.値 : '' };
  render();
}

function daySheetHTML() {
  const sh = S.sheet;
  const ds = sh.ds;
  const pats = (S.boot.patterns || []).filter(p => p.種別 === '勤務');
  const opt = o => `<button class="opt ${wishIs(sh, o) ? 'on' : ''}" onclick="daySetType('${o.k}')"><i class="ti ${o.icon}"></i>${o.label}</button>`;
  let extra = '';
  if (sh.種別 === '番希望') {
    extra = pats.length
      ? `<div class="field"><label>希望する番</label><div class="pat-grid">${pats.map(p =>
          `<button class="pat-btn ${sh.値 === p.記号 ? 'on' : ''}" onclick="daySetVal('${esc(p.記号)}')"><b>${esc(p.記号)}</b><small>${esc(p.開始)}${p.開始 ? '〜' : ''}${esc(p.終了)}</small></button>`).join('')}</div></div>`
      : `<div class="muted" style="margin-bottom:12px">勤務パターンがまだ登録されていません</div>`;
  } else if (sh.種別 === '時間希望') {
    extra = `<div class="field"><label>時間の希望</label>
      <input class="input" id="timeVal" maxlength="40" value="${esc(sh.値)}" placeholder="例：16:00まで／9:00から／早退したい">
      <div class="chips" style="margin-top:6px">${['15:00まで', '16:00まで', '17:00まで', '9:00から', '10:00から'].map(t =>
        `<button class="chip" onclick="$('#timeVal').value='${t}'">${t}</button>`).join('')}</div></div>`;
  }
  return `<div class="sheet-h"><h3>${fmtMD(ds)}（${WD[weekday(ds)]}）の希望</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="opt-grid">
      ${wishOpts().map(opt).join('')}
    </div>
    ${extra}
    <div class="btn-row">
      <button class="btn btn-ghost" style="flex:1" onclick="dayApply(true)"><i class="ti ti-eraser"></i>希望なし</button>
      ${!sh.種別 || WISH_OPTS.some(o => wishIs(sh, o)) ? '' : `<button class="btn btn-green" style="flex:2" onclick="dayApply(false)"><i class="ti ti-check"></i>決定</button>`}
    </div>
    <div class="note" style="margin-top:6px">押すとその日の希望が決まります。</div>`;
}

// 希望提出の表示（カレンダー／縦長）。端末ごとに覚える
function reqView() { return localStorage.getItem('shift_req_view') === 'list' ? 'list' : 'cal'; }
function setReqView(v) { localStorage.setItem('shift_req_view', v); render(); }
// 縦長表示のボタン：押すと決定、同じボタンをもう一度押すと取り消し
function reqTap(ds, k) {
  const e = S.req.entries[ds], o = WISH_OPTS.find(x => x.k === k); if (!o) return;
  if (wishIs(e, o)) delete S.req.entries[ds]; else S.req.entries[ds] = { 種別: o.種別, 値: o.値 };
  S.req.dirty = true;
  const y = window.scrollY; render(); window.scrollTo(0, y);
}
// 職員が選べる希望（押した時点で決まる）。k が園のルール「希望の種類」に入れる名前。早番・遅番は「番希望」で値が「早番」「遅番」
const WISH_OPTS = [
  { k: '休み希望', 種別: '休み希望', 値: '', short: '×', cls: 'm-off', icon: 'ti-moon', label: '休み希望（×）' },
  { k: '有給希望', 種別: '有給希望', 値: '', short: '有給', cls: 'm-paid', icon: 'ti-beach', label: '有給希望' },
  { k: '午前半休希望', 種別: '午前半休希望', 値: '', short: '午前半休', cls: 'm-half', icon: 'ti-sunrise', label: '午前半休' },
  { k: '午後半休希望', 種別: '午後半休希望', 値: '', short: '午後半休', cls: 'm-half', icon: 'ti-sunset', label: '午後半休' },
  { k: '夏季休暇希望', 種別: '夏季休暇希望', 値: '', short: '夏季休暇', cls: 'm-sp', icon: 'ti-sun', label: '夏季休暇' },
  { k: '早番', 種別: '番希望', 値: '早番', short: '早番', cls: 'm-pat', icon: 'ti-alarm', label: '早番希望' },
  { k: '遅番', 種別: '番希望', 値: '遅番', short: '遅番', cls: 'm-pat', icon: 'ti-moon-stars', label: '遅番希望' },
];
const WISH_DEFAULT = ['休み希望', '有給希望', '午前半休希望', '午後半休希望', '夏季休暇希望'];
function wishOpts() {
  const t = (S.req.data && S.req.data.wishTypes) || WISH_DEFAULT;
  return WISH_OPTS.filter(o => t.includes(o.k));
}
function wishIs(e, o) { return !!e && e.種別 === o.種別 && (o.値 === '' || String(e.値) === o.値); }
function daySetType(k) {
  // 押した時点で決定（1タップで入力できるように）
  const o = WISH_OPTS.find(x => x.k === k);
  if (o) { S.sheet.種別 = o.種別; S.sheet.値 = o.値; dayApply(false); return; }
  const t = k;
  const v = $('#timeVal'); if (v) S.sheet.値 = v.value;
  if (S.sheet.種別 !== t) S.sheet.値 = '';
  S.sheet.種別 = t; render();
}
function daySetVal(v) { S.sheet.値 = v; render(); }

function dayApply(clear) {
  const sh = S.sheet;
  if (!clear) {
    if (sh.種別 === '時間希望') sh.値 = ($('#timeVal').value || '').trim();
    if (!sh.種別) { toast('希望の種類をえらんでください'); return; }
    if (sh.種別 === '番希望' && !sh.値) { toast('希望する番をえらんでください'); return; }
    if (sh.種別 === '時間希望' && !sh.値) { toast('時間の希望を入力してください'); return; }
    S.req.entries[sh.ds] = { 種別: sh.種別, 値: sh.値 || '' };
  } else {
    delete S.req.entries[sh.ds];
  }
  S.req.dirty = true;
  S.sheet = null;
  render();
}

async function submitRequests() {
  const R = S.req;
  if (R.busy) return;
  const btn = $('#submitBtn'); if (btn) btn.disabled = true; // 二重タップ防止
  R.busy = true;
  try {
    const entries = Object.keys(R.entries).sort().map(ds => ({ 日付: ds, 種別: R.entries[ds].種別, 値: R.entries[ds].値 }));
    const res = await RequestAPI.save(R.month, entries, R.comment, R.staffId || undefined);
    R.data.submittedAt = res.submittedAt;
    R.dirty = false;
    toast('提出しました');
  } catch (e) { handleError(e); }
  R.busy = false;
  render();
}

// ============================================================
//  希望一覧（作成者）
// ============================================================
async function loadOverview() {
  S.ov.data = null; render();
  if (!S.ov.month) { render(); return; }
  try { S.ov.data = await RequestAPI.overview(S.garden, S.ov.month); S.ov.data.staff = activeStaff(S.ov.data.staff); }
  catch (e) { handleError(e); }
  render();
}
function ovPickMonth(ym) { S.ov.month = ym; loadOverview(); }

function ovMatrix() {
  const d = S.ov.data, ym = S.ov.month;
  const byStaff = {};
  d.requests.forEach(r => { (byStaff[r.職員id] = byStaff[r.職員id] || {})[r.日付] = r; });
  const cm = {}; d.comments.forEach(c => cm[c.職員id] = c);
  return { byStaff, cm, n: daysIn(ym) };
}

// 希望提出のページの下（作成者だけ）：希望の提出状況（提出済み・未提出・代理入力・依頼文・Excel/CSV）。希望の中身はシフト表で見る
function ovStatusHTML() {
  const months = S.boot.months.slice().sort((a, b) => a.年月 < b.年月 ? -1 : 1);
  if (!months.length) return '';
  const chips = months.slice(-4).map(m => `<button class="chip chip-sm ${m.年月 === S.ov.month ? 'on' : ''}" onclick="ovPickMonth('${m.年月}')">${ymLabel(m.年月)}</button>`).join('');
  const head = `<div class="section" style="margin-top:18px"><div class="section-title"><i class="ti ti-inbox"></i>希望の提出状況</div><div class="chips" style="margin-top:6px">${chips}</div></div>`;
  const d = S.ov.data;
  if (!d) return head + `<div class="loading"><i class="ti ti-loader-2"></i>読み込み中…</div>`;
  const { byStaff, cm } = ovMatrix();
  const kyu = Number((d.month || {}).公休数) || 0;
  const staff = d.staff;
  const submitted = staff.filter(s => cm[s.id]).length;
  const unsub = staff.filter(s => !cm[s.id]).map(s => esc(s.職員名)).join('、');
  const rows = staff.map(s => {
    const reqs = Object.values(byStaff[s.id] || {});
    const off = reqs.filter(r => r.種別 === '休み希望').length, paid = reqs.filter(r => r.種別 === '有給希望').length;
    const c = cm[s.id];
    return `<div class="row tap" onclick="ovProxy('${esc(s.id)}')" title="押すと、この人の希望を代理入力します">
      <div class="row-main"><div class="row-title">${esc(s.職員名)}${c && c.コメント ? ' <i class="ti ti-message" style="color:var(--gd)" title="希望・連絡あり"></i>' : ''}</div>
        <div class="row-sub">${c ? '提出 ' + fmtDateTime(c.提出日時) : '<span style="color:var(--rd);font-weight:700">未提出</span>'}　休み希望 <span class="${kyu && off > kyu ? 'bad' : ''}">${off}</span>日・有給 ${paid}日</div></div>
      <span class="muted" style="font-size:12px">代理入力</span><i class="ti ti-chevron-right" style="color:var(--tx3)"></i></div>`;
  }).join('');
  return head + `<div class="summary">
      <div class="sum-box"><div class="sum-n">${submitted}<span style="font-size:12px">/${staff.length}</span></div><div class="sum-l">提出済み</div></div>
      <div class="sum-box"><div class="sum-n">${kyu || '-'}</div><div class="sum-l">公休数</div></div>
      <div class="sum-box"><div class="sum-n" style="font-size:13px;padding-top:4px">${d.month && d.month.希望締切 ? fmtMD(d.month.希望締切) : '-'}</div><div class="sum-l">締切</div></div>
    </div>
    ${unsub ? `<div class="alert alert-warn"><i class="ti ti-alert-triangle"></i><div>未提出：${unsub}</div></div>` : ''}
    <div class="btn-row" style="margin:6px 0 10px">
      <button class="btn btn-green btn-sm" onclick="openRequestMsg()"><i class="ti ti-message-2"></i>Chatwork用の依頼文</button>
      <button class="btn btn-ghost btn-sm" onclick="copyForExcel()"><i class="ti ti-clipboard-copy"></i>希望をExcel用にコピー</button>
      <button class="btn btn-ghost btn-sm" onclick="downloadCSV()"><i class="ti ti-download"></i>希望のCSV</button>
    </div>
    <div class="card">${rows || '<div class="empty">職員がいません</div>'}</div>
    <div class="note" style="padding:4px 14px">名前を押すと、その人の希望を代理入力できます。${kyu ? `休み希望が公休数（${kyu}日）より多い人は、数が赤くなります。` : ''}希望の中身は「シフト表」で見られます。</div>`;
}

function overviewHTML() {
  const months = S.boot.months.slice().sort((a, b) => a.年月 < b.年月 ? -1 : 1);
  if (!months.length) return `<div class="empty">月がまだ登録されていません。左のメニューの「月の設定」で追加してください。</div>`;
  const chips = months.map(m => `<button class="chip ${m.年月 === S.ov.month ? 'on' : ''}" onclick="ovPickMonth('${m.年月}')">${ymLabel(m.年月)} <span class="badge ${STATE_BADGE[m.状態] || 'b-prep'}">${esc(stateLabel(m.状態))}</span></button>`).join('');
  const d = S.ov.data;
  if (!d) return `<div class="section"><div class="chips">${chips}</div></div><div class="loading"><i class="ti ti-loader-2"></i>読み込み中…</div>`;

  const ym = S.ov.month;
  const { byStaff, cm, n } = ovMatrix();
  const hol = {}; (d.holidays || []).forEach(h => hol[h.日付] = h.名称);
  const kyu = Number((d.month || {}).公休数) || 0;
  const staff = d.staff;
  const submitted = staff.filter(s => cm[s.id]).length;

  const dayCls = ds => { const w = weekday(ds); return hol[ds] ? 'hol' : w === 0 ? 'sun' : w === 6 ? 'sat' : ''; };
  let head = `<tr><th class="sticky">職員</th>`;
  for (let i = 1; i <= n; i++) { const ds = dateStr(ym, i); head += `<th class="${dayCls(ds)}" title="${esc(hol[ds] || '')}">${i}<br><small>${WD[weekday(ds)]}</small></th>`; }
  head += `<th>休希望</th><th>有給</th><th>提出</th></tr>`;

  const rows = staff.map(s => {
    const reqs = byStaff[s.id] || {};
    let tds = '';
    let off = 0, paid = 0;
    for (let i = 1; i <= n; i++) {
      const ds = dateStr(ym, i), r = reqs[ds], mk = reqMark(r);
      if (r && r.種別 === '休み希望') off++;
      if (r && r.種別 === '有給希望') paid++;
      tds += `<td class="${dayCls(ds)} ${mk ? mk.tcls : ''}" title="${mk ? esc(mk.full) : ''}">${mk ? esc(mk.text.length > 4 ? mk.text.slice(0, 4) + '…' : mk.text) : ''}</td>`;
    }
    const c = cm[s.id];
    const overCls = kyu && off > kyu ? 'over' : '';
    return `<tr class="${c ? '' : 'unsub'}"><td class="sticky"><span class="name-link" onclick="ovProxy('${esc(s.id)}')">${esc(s.職員名)}</span>${c && c.コメント ? ' <i class="ti ti-message" title="コメントあり" style="color:var(--gd)"></i>' : ''}</td>
      ${tds}<td class="${overCls}">${off}</td><td>${paid}</td><td>${c ? fmtDateTime(c.提出日時) : '<span style="color:var(--rd)">未提出</span>'}</td></tr>`;
  }).join('');

  const comments = staff.filter(s => cm[s.id] && cm[s.id].コメント).map(s =>
    `<div class="cmt-item"><div class="cmt-name">${esc(s.職員名)}</div><div class="cmt-text">${esc(cm[s.id].コメント)}</div></div>`).join('');

  const unsub = staff.filter(s => !cm[s.id]).map(s => esc(s.職員名)).join('、');

  return `<div class="section"><div class="chips">${chips}</div></div>
    <div class="summary">
      <div class="sum-box"><div class="sum-n">${submitted}<span style="font-size:12px">/${staff.length}</span></div><div class="sum-l">提出済み</div></div>
      <div class="sum-box"><div class="sum-n">${kyu || '-'}</div><div class="sum-l">公休数</div></div>
      <div class="sum-box"><div class="sum-n" style="font-size:13px;padding-top:4px">${d.month && d.month.希望締切 ? fmtMD(d.month.希望締切) : '-'}</div><div class="sum-l">締切</div></div>
    </div>
    ${unsub ? `<div class="alert alert-warn"><i class="ti ti-alert-triangle"></i><div>未提出：${unsub}</div></div>` : ''}
    ${kyu ? `<div class="muted" style="padding:0 12px 6px">休み希望が公休数（${kyu}日）より多い人は、休希望の数が赤くなります。名前をタップすると代理入力できます。</div>` : ''}
    <div class="tbl-wrap"><table class="tbl"><thead>${head}</thead><tbody>${rows}</tbody></table></div>
    <div class="section"><div class="btn-row">
      <button class="btn btn-green btn-sm" onclick="copyForExcel()"><i class="ti ti-clipboard-copy"></i>Excel貼り付け用にコピー</button>
      <button class="btn btn-ghost btn-sm" onclick="downloadCSV()"><i class="ti ti-download"></i>CSVダウンロード</button>
      <button class="btn btn-ghost btn-sm" onclick="openRequestMsg()"><i class="ti ti-message-2"></i>Chatwork用の依頼文</button>
    </div>
    <div class="note" style="margin-top:6px">「Excel貼り付け用にコピー」は、職員の並び順で1日〜末日の希望（×・有・前半・後半・夏季）をコピーします。勤務表の1日目のセル（例：E6）を選んで貼り付けてください。</div></div>
    <div class="section"><div class="section-title"><i class="ti ti-message"></i>希望・連絡</div></div>
    <div class="card">${comments || '<div class="empty">コメントはまだありません</div>'}</div>`;
}

function ovProxy(staffId) {
  S.req.staffId = staffId === S.boot.me.id ? '' : staffId;
  S.req.month = S.ov.month;
  go('request');
}

function copyForExcel() {
  const d = S.ov.data, ym = S.ov.month;
  const { byStaff, n } = ovMatrix();
  const lines = d.staff.map(s => {
    const reqs = byStaff[s.id] || {};
    const cols = [];
    for (let i = 1; i <= n; i++) cols.push(reqExcel(reqs[dateStr(ym, i)]));
    return cols.join('\t');
  });
  const text = lines.join('\n');
  const done = () => toast(`${d.staff.length}人分をコピーしました`);
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}
function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); done(); } catch (_) { toast('コピーできませんでした'); }
  ta.remove();
}

function downloadCSV() {
  const d = S.ov.data, ym = S.ov.month;
  const { byStaff, cm, n } = ovMatrix();
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const header = ['職員名', '職種', '配置区分'];
  for (let i = 1; i <= n; i++) header.push(`${i}(${WD[weekday(dateStr(ym, i))]})`);
  header.push('休み希望数', '有給希望数', '希望・連絡', '提出日時');
  const rows = d.staff.map(s => {
    const reqs = byStaff[s.id] || {};
    const r = [s.職員名, s.職種名, s.配置区分];
    let off = 0, paid = 0;
    for (let i = 1; i <= n; i++) {
      const x = reqs[dateStr(ym, i)];
      if (x && x.種別 === '休み希望') off++;
      if (x && x.種別 === '有給希望') paid++;
      r.push(x ? (x.種別 === '番希望' ? x.値 + (/番$/.test(x.値) ? '希望' : '番希望') : reqExcel(x)) : '');
    }
    const c = cm[s.id];
    r.push(off, paid, c ? c.コメント : '', c ? fmtDateTime(c.提出日時) : '未提出');
    return r.map(q).join(',');
  });
  const csv = '﻿' + [header.map(q).join(',')].concat(rows).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `シフト希望_${S.garden}_${ym}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ============================================================
//  職員（作成者）
// ============================================================
// ---------- クラスの色（園のルールJSONの「クラス色」に保存。全端末で共通） ----------
const CLASS_COLOR_DEFAULT = { '0歳児': '#F6C9D0', '1歳児': '#F9D9B5', '2歳児': '#F5EBA8', '3歳児': '#CDE8C4', '4歳児': '#BFDDF0', '5歳児': '#D9CCEF', '3・4歳児': '#C9E6DF', '4・5歳児': '#C8D3F0', '3・4・5歳児': '#E3D7C3', 'フリー': '#E2E2E2', '給食室': '#F3DDC8', '事務室': '#D9E3E8' };
function classColors(rules) { return Object.assign({}, CLASS_COLOR_DEFAULT, ((rules || S.boot.rules || {}).クラス色) || {}); }
function classColor(cls, rules) { if (!cls) return ''; const cc = classColors(rules); return cc[cls] || cc[guessClass(cls)] || ''; }
function classDot(cls) { const c = classColor(cls); return c ? `<span class="cls-dot" style="background:${esc(c)}"></span>` : ''; }
async function saveClassColor(cls, color) {
  const r = ShiftRules.mergeRules(S.boot.rules);
  r.クラス色 = Object.assign({}, r.クラス色 || {}, { [cls]: color });
  try {
    await ShiftAPI.saveRules(S.garden, r);
    S.boot.rules = r;
    if (typeof RP !== 'undefined' && RP.r) RP.r.クラス色 = r.クラス色;
    if (typeof SH !== 'undefined' && SH.data) SH.data.rules = Object.assign({}, SH.data.rules || {}, { クラス色: r.クラス色 });
    toast(`${cls}の色を保存しました`); render();
  } catch (e) { handleError(e); }
}
async function resetClassColors() {
  if (!confirm('クラスの色を最初の色に戻しますか？')) return;
  const r = ShiftRules.mergeRules(S.boot.rules); r.クラス色 = {};
  try { await ShiftAPI.saveRules(S.garden, r); S.boot.rules = r; if (typeof RP !== 'undefined' && RP.r) RP.r.クラス色 = {}; if (typeof SH !== 'undefined' && SH.data) SH.data.rules = Object.assign({}, SH.data.rules || {}, { クラス色: {} }); toast('最初の色に戻しました'); render(); }
  catch (e) { handleError(e); }
}
function classColorsHTML() {
  const used = [...new Set((S.boot.staff || []).map(s => s.担当クラス).filter(Boolean))];
  const list = CLASSES.concat(used.filter(c => !CLASSES.includes(c) && !guessClass(c)));
  const cc = classColors();
  return `<div class="card" style="padding:12px 14px">
    <div class="rp-inline" style="margin-bottom:8px"><b><i class="ti ti-palette"></i> クラスの色</b><span class="muted" style="font-size:12px">色の四角を押して選ぶと、すぐ保存されます（シフト表と職員一覧の色）</span>
      <span class="sh-spacer"></span><button class="btn btn-ghost btn-sm" onclick="resetClassColors()">最初の色に戻す</button></div>
    <div class="cls-colors">${list.map(c => `<label class="cls-color"><input type="color" value="${esc(cc[c] || '#ffffff')}" onchange="saveClassColor(${esc(JSON.stringify(c))}, this.value)"><span>${esc(c)}</span></label>`).join('')}</div></div>`;
}

// ---------- クラスの境界線（シフト表で、この人の行の下に太い線を引くか） ----------
// ルールJSON「境界線」{ 職員id: true（引く）| false（引かない）}。ないときは、次の人とクラスがちがえば引く
function clsKeyOf(st) { const c = (st && st.担当クラス) || ''; return guessClass(c) || c; }
function boundaryAuto(list, i) { return i < list.length - 1 && clsKeyOf(list[i]) !== clsKeyOf(list[i + 1]); }
function boundaryAfter(list, i, rules) {
  if (i >= list.length - 1) return false;
  const ov = ((rules || S.boot.rules || {}).境界線 || {})[list[i].id];
  return typeof ov === 'boolean' ? ov : boundaryAuto(list, i);
}
async function toggleBoundary(i) {
  const by = Object.fromEntries((S.boot.staff || []).map(s => [s.id, s]));
  const list = S.staffOrder.map(id => by[id]).filter(Boolean);
  const st = list[i]; if (!st) return;
  const old = (S.boot.rules || {}).境界線 || {}, map = Object.assign({}, old);
  const next = !boundaryAfter(list, i);
  if (next === boundaryAuto(list, i)) delete map[st.id]; else map[st.id] = next;
  const put = m => {
    S.boot.rules = Object.assign({}, S.boot.rules || {}, { 境界線: m });
    if (typeof RP !== 'undefined' && RP.r) RP.r.境界線 = m;
    if (typeof SH !== 'undefined' && SH.data) SH.data.rules = Object.assign({}, SH.data.rules || {}, { 境界線: m });
  };
  put(map); render();
  try {
    const r = ShiftRules.mergeRules(S.boot.rules); r.境界線 = map;
    await ShiftAPI.saveRules(S.garden, r);
    toast(next ? '境界線を引きました' : '境界線をなくしました');
  } catch (e) { put(old); render(); handleError(e); }
}

// ---------- 並べ替え：S.staffOrder が配列（職員idの順）のときは並べ替えモード ----------
function staffOrderStart() { S.staffSel = null; S.staffOrder = (S.boot.staff || []).map(s => s.id); render(); }
function staffOrderMove(i, d) {
  const a = S.staffOrder, j = i + d; if (j < 0 || j >= a.length) return;
  [a[i], a[j]] = [a[j], a[i]]; render();
}
function staffOrderByClass() {
  const by = Object.fromEntries((S.boot.staff || []).map(s => [s.id, s]));
  const rank = s => { const c = (s && s.担当クラス) || ''; const k = CLASSES.indexOf(guessClass(c) || c); return k >= 0 ? k : c ? CLASSES.length : CLASSES.length + 1; };
  const pos = Object.fromEntries(S.staffOrder.map((id, i) => [id, i]));
  S.staffOrder.sort((a, b) => rank(by[a]) - rank(by[b]) || pos[a] - pos[b]);
  render(); toast('クラス順に並べました（まだ保存していません）');
}
let staffDragId = null;
function staffDrop(toId) {
  const a = S.staffOrder, from = a.indexOf(staffDragId), to = a.indexOf(toId);
  if (from < 0 || to < 0 || from === to) return;
  a.splice(to, 0, a.splice(from, 1)[0]); staffDragId = null; render();
}
async function staffOrderSave() {
  const by = Object.fromEntries((S.boot.staff || []).map(s => [s.id, s]));
  const changed = S.staffOrder.map((id, i) => [by[id], String(i + 1)]).filter(([s, o]) => s && String(s.並び順) !== o);
  const btn = document.getElementById('orderSave'); if (btn) btn.disabled = true;
  let ok = 0, done = false;
  try {
    for (const [s, o] of changed) {
      if (btn) btn.innerHTML = `<i class="ti ti-loader"></i>保存中… ${ok + 1}/${changed.length}`;
      await StaffAPI.save({ id: s.id, 園: s.園, 職員名: s.職員名, 職種名: s.職種名, 配置区分: s.配置区分, 担当クラス: s.担当クラス, 雇用形態: s.雇用形態, 権限: s.権限, 並び順: o });
      ok++;
    }
    done = true; toast(changed.length ? '並び順を保存しました' : '並び順は変わっていません');
  } catch (e) { handleError(e); toast(`${ok}人まで保存しました。もう一度「並び順を保存」を押してください`); }
  await loadBoot();
  if (done) S.staffOrder = null;   // 読み直したあとで、保存した順に作り直す
  render();
}
function staffOrderDirty() { return S.staffOrder.join(',') !== (S.boot.staff || []).map(s => s.id).join(','); }
function staffOrderHTML() {
  const by = Object.fromEntries((S.boot.staff || []).map(s => [s.id, s]));
  const a = S.staffOrder.filter(id => by[id]);
  const dirty = staffOrderDirty();
  const noPin = (S.boot.staff || []).filter(s => !s.PIN設定済み && s.id !== S.boot.me.id), nLeave = a.filter(id => onLeave(id)).length;
  const list = a.map(id => by[id]);
  const rows = a.map((id, i) => { const s = by[id]; const c = classColor(s.担当クラス);
    const bnd = i < a.length - 1 ? (() => { const on = boundaryAfter(list, i); const auto = boundaryAuto(list, i);
      return `<div class="bnd ${on ? 'on' : ''}" onclick="toggleBoundary(${i})" title="押すと、シフト表のこの位置の境界線を引く／引かないを切り替えます"><span class="bnd-line"></span><span class="bnd-lbl">${on ? '境界線あり' : '境界線なし'}${on !== auto ? '（手動）' : ''}</span></div>`; })() : '';
    return `<div class="row order-row" draggable="true" ondragstart="staffDragId='${esc(id)}';this.classList.add('dragging')" ondragend="this.classList.remove('dragging')" ondragover="event.preventDefault()" ondrop="event.preventDefault();staffDrop('${esc(id)}')" style="${c ? `border-left:6px solid ${esc(c)}` : ''}">
      <i class="ti ti-grip-vertical" style="color:var(--tx3);cursor:grab"></i><span class="muted" style="width:22px;text-align:right">${i + 1}</span>
      <div class="row-main tap" onclick="openStaffSheet('${esc(id)}')" title="押すと編集"><div class="row-title">${esc(s.職員名)} ${s.権限 !== '職員' ? `<span class="badge b-role">${esc(s.権限)}</span>` : ''}</div><div class="row-sub">${esc([s.担当クラス || '（クラスなし）', s.職種名, s.雇用形態].filter(Boolean).join('・'))}</div>
        ${condSummary(s.id) ? `<div class="row-sub" style="color:var(--bl)"><i class="ti ti-list-check"></i> ${esc(condSummary(s.id))}</div>` : ''}</div>
      ${onLeave(s.id) ? '<span class="badge b-leave">休職中</span>' : ''}${hiddenOnTable(s.id) ? '<span class="badge b-leave" title="シフト表に出していません（ほかの現場に出勤など）">表に出さない</span>' : ''}${pinBadge(s)}
      <button class="icon-btn" title="上へ" onclick="staffOrderMove(${i},-1)" ${i ? '' : 'disabled'}><i class="ti ti-arrow-up"></i></button>
      <button class="icon-btn" title="下へ" onclick="staffOrderMove(${i},1)" ${i < a.length - 1 ? '' : 'disabled'}><i class="ti ti-arrow-down"></i></button></div>${bnd}`; }).join('');
  return `<div class="page-narrow">
    <div class="section" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
      <div class="section-title" style="margin:0"><i class="ti ti-users"></i>${esc(S.garden)}の職員（${a.length}人${nLeave ? `・うち休職中${nLeave}人` : ''}）</div>
      <div class="btn-row"><button class="btn btn-ghost btn-sm" onclick="S.staffSel=[];render()"><i class="ti ti-square-check"></i>選んで削除</button>
        <button class="btn btn-ghost btn-sm" onclick="openStaffCSV()"><i class="ti ti-file-import"></i>CSVから取り込む</button>
        <button class="btn btn-primary btn-sm" onclick="openStaffSheet('')"><i class="ti ti-plus"></i>追加</button></div></div>
    ${dirty ? `<div class="order-bar"><i class="ti ti-arrows-sort"></i><span style="flex:1">並び順を変えました（まだ保存していません）</span>
      <button class="btn btn-ghost btn-sm" onclick="S.staffOrder=null;render()">元に戻す</button>
      <button class="btn btn-primary btn-sm" id="orderSave" onclick="staffOrderSave()"><i class="ti ti-check"></i>並び順を保存</button></div>` : ''}
    ${noPin.length ? `<div class="alert alert-warn"><i class="ti ti-key"></i><div style="flex:1">初期パスワードをまだ発行していない職員が<b>${noPin.length}人</b>います。発行するまでログインできません。</div><button class="btn btn-ghost btn-sm" onclick="bulkInitPin()">まとめて発行</button></div>` : ''}
    <div class="note" style="padding:0 14px 6px">名前を押すと編集できます。順番は、行をつかんで動かすか ↑↓ で直して「並び順を保存」を押してください（シフト表・希望の提出状況・Excel用コピーの行の順になります）。<br>行と行のあいだの「境界線あり／なし」を押すと、シフト表のその位置に太い線を引くかを切り替えられます（すぐ保存）。合同で過ごすクラスの間は「なし」にしてください。</div>
    ${classColorsHTML()}
    <div class="card" style="margin-top:10px">${rows}</div>
  </div>`;
}

// 選んで一括削除：S.staffSel が配列のときは選ぶモード
function canDeleteStaff(s) { return s.id !== S.boot.me.id && (s.権限 !== '管理者' || S.boot.me.権限 === '管理者'); }
function staffSelToggle(id) { const a = S.staffSel; const k = a.indexOf(id); k < 0 ? a.push(id) : a.splice(k, 1); render(); }
function staffSelAll() {
  const ok = (S.boot.staff || []).filter(canDeleteStaff).map(s => s.id);
  S.staffSel = S.staffSel.length === ok.length ? [] : ok; render();
}
async function staffDeleteSelected() {
  const ids = S.staffSel.slice(); if (!ids.length) return;
  const names = (S.boot.staff || []).filter(s => ids.includes(s.id)).map(s => s.職員名);
  if (!confirm(`${ids.length}人を削除しますか？\n${names.slice(0, 10).join('、')}${names.length > 10 ? ' ほか' : ''}\n（ログインできなくなります。提出済みの希望はスプレッドシートに残ります）`)) return;
  let ok = 0;
  try {
    for (const id of ids) { toast(`削除中… ${ok + 1}/${ids.length}`); await StaffAPI.delete(id); ok++; }
    toast(`${ok}人を削除しました`); S.staffSel = null;
  } catch (e) { handleError(e); toast(`${ok}人まで削除しました`); S.staffSel = ids.slice(ok); }
  await loadBoot(); render();
}
// 休職中（産休・育休など）：個人条件の「休職」。シフト表・希望一覧・ルールの個人に出さない
function onLeave(id, conds) { return !!(((conds || S.boot.conds || {})[id] || {}).休職); }
function activeStaff(list, conds) { return (list || []).filter(s => !onLeave(s.id, conds)); }
// シフト表に出さない（ほかの現場に出勤している人など）：個人条件の「表に出さない」。希望の提出はできる。入力済みのシフトは残す
function hiddenOnTable(id, conds) { return !!(((conds || S.boot.conds || {})[id] || {}).表に出さない); }
function pinBadge(s) {
  if (!s.PIN設定済み) return '<span class="badge b-open" title="初期パスワードを発行するまでログインできません">パスワード未発行</span>';
  return s.初期PIN ? '<span class="badge b-open" title="まだ自分のパスワードに変えていません">初期パスワード</span>' : '';
}
// 初期パスワードを1人ずつ別の番号で発行して、一覧を見せる
async function issuePins(ids) {
  const list = await StaffAPI.issuePins(ids);
  await loadBoot();
  S.sheet = { type: 'pinlist', lock: true, list }; render();
}
async function bulkInitPin() {
  const targets = (S.boot.staff || []).filter(s => !s.PIN設定済み && s.id !== S.boot.me.id && (s.権限 !== '管理者' || S.boot.me.権限 === '管理者'));
  if (!targets.length || S.issuing) return;
  if (!confirm(`${targets.length}人に、1人ずつ別の初期パスワードを発行します。\n番号は発行したときだけ見られます。よろしいですか？`)) return;
  S.issuing = true; toast('発行しています…');
  try { await issuePins(targets.map(s => s.id)); } catch (e) { handleError(e); }
  S.issuing = false;
}
function pinListText() { return S.sheet.list.map(x => `${x.職員名}　${x.pin}`).join('\n'); }
function pinListHTML() {
  return `<div class="sheet-h"><h3>初期パスワードを発行しました</h3></div>
    <div class="alert alert-warn" style="margin:0 0 10px"><i class="ti ti-alert-triangle"></i><div>この番号は、<b>閉じるともう見られません</b>。控えてから、本人だけに伝えてください。本人がログインすると、自分のパスワードを決める画面が出ます。</div></div>
    <div class="card">${S.sheet.list.map(x => `<div class="row"><div class="row-main"><div class="row-title">${esc(x.職員名)}</div></div><b style="font-size:18px;letter-spacing:2px">${esc(x.pin)}</b></div>`).join('')}</div>
    <div class="btn-row" style="margin-top:12px"><button class="btn btn-ghost" style="flex:1" onclick="copyText(pinListText(),'コピーしました')"><i class="ti ti-clipboard-copy"></i>コピーする</button>
      <button class="btn btn-green" style="flex:1" onclick="S.sheet=null;render()"><i class="ti ti-check"></i>控えたので閉じる</button></div>`;
}
function staffHTML() {
  // ふだんは並べ替えの形で出す（名前を押すと編集）。「選んで削除」のときだけ、選ぶ一覧にする
  if (!Array.isArray(S.staffSel)) {
    const ids = (S.boot.staff || []).map(s => s.id);
    if (!Array.isArray(S.staffOrder) || S.staffOrder.length !== ids.length || ids.some(id => !S.staffOrder.includes(id))) S.staffOrder = ids;
    return staffOrderHTML();
  }
  const all = S.boot.staff || [];
  const list = activeStaff(all).concat(all.filter(s => onLeave(s.id)));
  const sel = Array.isArray(S.staffSel) ? S.staffSel : null;
  const noPin = all.filter(s => !s.PIN設定済み && s.id !== S.boot.me.id);
  const rows = list.map(s => sel ? `<div class="row tap ${sel.includes(s.id) ? 'row-sel' : ''}" ${canDeleteStaff(s) ? `onclick="staffSelToggle('${esc(s.id)}')"` : 'style="opacity:.5"'}>
      <input type="checkbox" ${sel.includes(s.id) ? 'checked' : ''} ${canDeleteStaff(s) ? '' : 'disabled'} style="width:18px;height:18px;pointer-events:none">
      <div class="row-main"><div class="row-title">${esc(s.職員名)}${canDeleteStaff(s) ? '' : ' <span class="muted" style="font-size:11px">（削除できません）</span>'}</div>
      <div class="row-sub">${esc([s.職種名, staffPlaceText(s), s.担当クラス, s.雇用形態].filter(Boolean).join('・'))}</div></div></div>`
    : `<div class="row tap" onclick="openStaffSheet('${esc(s.id)}')" style="${classColor(s.担当クラス) ? `border-left:6px solid ${esc(classColor(s.担当クラス))}` : ''}">
      <div class="row-main"><div class="row-title">${esc(s.職員名)} ${s.権限 !== '職員' ? `<span class="badge b-role">${esc(s.権限)}</span>` : ''}</div>
      <div class="row-sub">${esc([s.職種名, staffPlaceText(s), s.担当クラス, s.雇用形態].filter(Boolean).join('・'))}</div>
      ${condSummary(s.id) ? `<div class="row-sub" style="color:var(--bl)"><i class="ti ti-list-check"></i> ${esc(condSummary(s.id))}</div>` : ''}</div>
      ${onLeave(s.id) ? '<span class="badge b-leave">休職中</span>' : ''}${hiddenOnTable(s.id) ? '<span class="badge b-leave" title="シフト表に出していません（ほかの現場に出勤など）">表に出さない</span>' : ''}${pinBadge(s)}
      <i class="ti ti-chevron-right" style="color:var(--tx3)"></i></div>`).join('');
  return `<div class="page-narrow">
    <div class="section" style="display:flex;justify-content:space-between;align-items:center">
      <div class="section-title" style="margin:0"><i class="ti ti-users"></i>${esc(S.garden)}の職員（${list.length}人${list.length - activeStaff(all).length ? `・うち休職中${list.length - activeStaff(all).length}人` : ''}）</div>
      ${sel ? `<div class="btn-row"><button class="btn btn-ghost btn-sm" onclick="staffSelAll()"><i class="ti ti-checks"></i>すべて選ぶ／外す</button>
        <button class="btn btn-ghost btn-sm" onclick="S.staffSel=null;render()">やめる</button>
        <button class="btn btn-danger btn-sm" onclick="staffDeleteSelected()" ${sel.length ? '' : 'disabled'}><i class="ti ti-trash"></i>${sel.length}人を削除</button></div>`
      : `<div class="btn-row"><button class="btn btn-ghost btn-sm" onclick="staffOrderStart()"><i class="ti ti-arrows-sort"></i>並べ替え・クラスの色</button>
        <button class="btn btn-ghost btn-sm" onclick="S.staffSel=[];render()"><i class="ti ti-square-check"></i>選んで削除</button>
        <button class="btn btn-ghost btn-sm" onclick="openStaffCSV()"><i class="ti ti-file-import"></i>CSVから取り込む</button>
        <button class="btn btn-primary btn-sm" onclick="openStaffSheet('')"><i class="ti ti-plus"></i>追加</button></div>`}</div>
    ${sel ? '<div class="note" style="padding:0 14px 6px">削除する職員をクリックして選んでください。自分と管理者は削除できません。</div>' : ''}
    ${!sel && noPin.length ? `<div class="alert alert-warn"><i class="ti ti-key"></i><div style="flex:1">初期パスワードをまだ発行していない職員が<b>${noPin.length}人</b>います。発行するまでログインできません。</div><button class="btn btn-ghost btn-sm" onclick="bulkInitPin()">まとめて発行</button></div>` : ''}
    <div class="card">${rows || '<div class="empty">まだ登録されていません</div>'}</div>
    <div class="note" style="padding:0 14px">並び順は、シフト表・希望の提出状況と「Excel用にコピー」の行の順番になります。勤務表の行の順番と合わせてください。</div>
  </div>`;
}

function condSummary(sid) {
  const c = (S.boot.conds || {})[sid];
  if (!c) return '';
  const out = [];
  if (c.入れる番 && c.入れる番.length) out.push(c.入れる番.join('・') + 'のみ');
  if (condSatLabel(c)) out.push(condSatLabel(c));
  const fx = (c.固定休 || []).filter(i => i !== 6); if (fx.length) out.push(fx.map(i => WD[i]).join('') + '曜休み');
  if (c.公休数 !== undefined) out.push('公休' + c.公休数 + '日');
  if (condRunLabel(c)) out.push(condRunLabel(c));
  if (c.月時間下限) out.push(c.月時間下限 + 'h以上');
  if (c.月時間上限) out.push(c.月時間上限 + 'h以下');
  if (c.月給与上限) out.push('月' + Number(c.月給与上限).toLocaleString() + '円まで');
  if (c.加算 && c.加算.length) out.push('加算：' + c.加算.join('・'));
  if (c.メモ) out.push('メモ：' + (c.メモ.length > 30 ? c.メモ.slice(0, 30).replace(/\n/g, ' ') + '…' : c.メモ.replace(/\n/g, ' ')));
  return out.join('／');
}

// ---------- 職員をCSV（または貼り付け）からまとめて登録 ----------
const STAFF_KEYS = {
  name: /職員名|氏名|名前|お名前|スタッフ|name/i,
  job: /職種|資格|役職|職名/,
  place: /配置区分/,
  cls: /クラス|担当|組|所属/,
  garden: /^園$|園名|施設|事業所/,
  emp: /雇用|勤務形態|形態|常勤|パート/,
};
function openStaffCSV() { S.sheet = { type: 'staffcsv', rows: null, files: [] }; render(); }
// 職種（決まった選択肢）と、配置基準での数え方（配置区分）
const JOBS = ['保育士', '子育て支援員', 'みなし保育士', '保育補助', '看護師', '准看護師', '栄養士', '調理師', '調理補助', '補助', '雑務', '事務員', '園長'];
const JOB_PLACE = { 保育士: '保育士', 子育て支援員: '子育て支援員', みなし保育士: 'みなし保育士', 看護師: 'みなし保育士', 准看護師: 'みなし保育士' };
function placeOfJob(job) { return JOB_PLACE[job] || 'その他'; }
// CSVの役職・職種などの文字から職種を推測（クラス担任・統括・初任者などは保育士）
function guessJob(s) {
  s = String(s || '').replace(/\s+/g, '');
  if (JOBS.includes(s)) return s;
  if (/准看護/.test(s)) return '准看護師';
  if (/看護/.test(s)) return '看護師';
  if (/みなし/.test(s)) return 'みなし保育士';
  if (/支援員/.test(s)) return '子育て支援員';
  if (/保育補助|補助保育|保育助手/.test(s)) return '保育補助';
  if (/栄養/.test(s)) return '栄養士';
  if (/調理補助|調理助手|調理員補助/.test(s)) return '調理補助';
  if (/調理|給食|厨房|コック/.test(s)) return '調理師';
  if (/雑務|用務/.test(s)) return '雑務';
  if (/事務/.test(s)) return '事務員';
  if (/園長|施設長/.test(s)) return '園長';
  return '保育士';
}
// 担当クラス（決まった選択肢。空＝なし・フリー）
const CLASSES = ['0歳児', '1歳児', '2歳児', '3歳児', '4歳児', '5歳児', '3・4歳児', '4・5歳児', '3・4・5歳児', 'フリー', '給食室', '事務室'];
function guessClass(s) {
  s = String(s || '').replace(/\s+/g, '').replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)).replace(/[･,、・]/g, '・');
  if (CLASSES.includes(s)) return s;
  const m = s.match(/^([0-5](?:・[0-5])*)歳(児)?$/);
  if (m && CLASSES.includes(m[1] + '歳児')) return m[1] + '歳児';
  if (/給食|調理|厨房/.test(s)) return '給食室';
  if (/事務/.test(s)) return '事務室';
  return '';
}
function classSelect(attrs, cur) {
  cur = cur || '';
  const list = !cur || CLASSES.includes(cur) ? CLASSES : CLASSES.concat([cur]);
  return `<select class="input" ${attrs}><option value="" ${cur ? '' : 'selected'}>（なし）</option>${list.map(c => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
}
function jobSelect(attrs, cur) {
  const list = JOBS.includes(cur) || !cur ? JOBS : JOBS.concat([cur]);
  return `<select class="input" ${attrs}>${list.map(j => `<option ${j === cur ? 'selected' : ''}>${esc(j)}</option>`).join('')}</select>`;
}
function guessPlacement(s) {
  s = String(s || '');
  if (PLACEMENTS_LIST().includes(s)) return s;
  if (/みなし|准看護|看護/.test(s)) return 'みなし保育士';
  if (/保育士|保育教諭/.test(s)) return '保育士';
  if (/子育て支援員|支援員/.test(s)) return '子育て支援員';
  if (/調理|栄養|事務|用務|運転|清掃|園長|施設長/.test(s)) return 'その他';
  return '保育士';
}
function PLACEMENTS_LIST() { return (S.boot.constants && S.boot.constants.PLACEMENTS) || ['保育士', 'みなし保育士', '子育て支援員', '加算職員', 'その他']; }
function guessEmp(s) { return /パート|非常勤|アルバイト|短時間/.test(String(s || '')) ? 'パート' : '常勤'; }
// 職員名ではないもの（園名・クラス名・見出しや合計の行など）
function notPersonName(s) {
  s = String(s || '').replace(/\s+/g, '');
  if (!s) return true;
  const gardens = ['西新', '原', 'たの津', 'ちくし野'].concat(S.boot.gardens || []);
  if (gardens.includes(s) || gardens.some(g => s === g + '園' || s === g + '保育園')) return true;
  if (/\d/.test(s) || /管理者|事務局|共用|ゲスト|テスト/.test(s)) return true;   // うみ1 などのクラス用・共用アカウント
  // 部屋・グループ・部署の名前（以上児・未満児・給食など）
  if (/^(以上児|未満児|乳児|幼児|給食|調理|調理室|厨房|事務|事務室|職員室|保健室|ホール|全体|全員|代表|本部|延長|預かり|一時保育)$|以上児|未満児|給食室/.test(s)) return true;
  if (/保育園|保育所|こども園|園$|組$|クラス|歳児|^\d+[歳才]|[歳才]$|乳児|幼児|フリー|合計|小計|^計$|^No\.?\d*$|^\d+$/i.test(s)) return true;
  const kids = (((typeof RP !== 'undefined' && RP.r) || S.boot.rules || {}).児童 || []).map(k => String(k.クラス || '').replace(/\s+/g, ''));
  if (kids.includes(s)) return true;
  return STAFF_KEYS.name.test(s) || STAFF_KEYS.job.test(s) || /園名|クラス名/.test(s);   // 見出しの文字
}
function staffRowsFromTable(table) {
  if (!table.length) return [];
  // 見出しの行（名前らしい項目がある行）を探す
  const nameHead = h => STAFF_KEYS.name.test(h) && !/園|クラス|組|ふりがな|フリガナ|かな|カナ/.test(h);
  let hi = table.slice(0, 10).findIndex(r => r.some(x => nameHead(String(x).trim())));
  let header, body;
  if (hi >= 0) { header = table[hi].map(x => String(x).trim()); body = table.slice(hi + 1); }
  else {
    // 見出しがないとき：人の名前らしい値がいちばん多い列を名前の列にする
    const w = Math.max(...table.map(r => r.length));
    let best = 0, bestN = -1;
    for (let i = 0; i < w; i++) {
      const n = table.filter(r => { const v = String(r[i] || '').trim(); return v && !notPersonName(v) && !/\d/.test(v) && v.length <= 15; }).length;
      if (n > bestN) { best = i; bestN = n; }
    }
    header = Array.from({ length: w }, (_, i) => i === best ? '職員名' : `列${i + 1}`);
    body = table;
  }
  const col = re => header.findIndex(h => re.test(h) && !/園名|^園$/.test(h));
  const gi = header.findIndex(h => STAFF_KEYS.garden.test(h));
  const ci = { name: header.findIndex(nameHead), job: col(STAFF_KEYS.job), place: col(STAFF_KEYS.place), cls: col(STAFF_KEYS.cls), emp: col(STAFF_KEYS.emp) };
  if (ci.name < 0) ci.name = 0;
  const have = new Set((S.boot.staff || []).map(s => s.職員名.replace(/\s+/g, '')));
  const seen = new Set();
  return body.map(r => {
    const g = i => (i >= 0 && r[i] != null ? String(r[i]).trim() : '');
    const name = g(ci.name).replace(/[\s　]+/g, ' ').trim();
    if (!name || notPersonName(name)) return null;   // 園名・クラス名・見出しの行は読まない
    if (gi >= 0 && g(gi) && !g(gi).includes(S.garden)) return null;   // ほかの園の人は読まない
    const key = name.replace(/\s+/g, '');
    if (seen.has(key)) return null;   // 同じ人の2行目以降（日ごとの記録など）は1人にまとめる
    seen.add(key);
    const dup = have.has(key);
    let job = g(ci.job), cls = g(ci.cls), emp = g(ci.emp);
    // 見出しがないとき：名前以外のセルの中身から推測（園名・番号は使わない）
    if (hi < 0) r.map(x => String(x || '').trim()).filter((x, i) => x && i !== ci.name).forEach(x => {
      const xs = x.replace(/\s+/g, '');
      if (['西新', '原', 'たの津', 'ちくし野'].some(gn => xs === gn || xs === gn + '園' || xs === gn + '保育園') || /保育園|保育所|こども園/.test(xs) || /^\d+$/.test(xs)) return;
      if (!emp && /常勤|正社員|正職員|パート|非常勤|アルバイト|短時間/.test(x)) emp = x;
      else if (!cls && /歳|才|組|クラス|フリー|乳児|幼児/.test(x)) cls = x;
      else if (!job && /保育|看護|調理|栄養|事務|用務|支援員|園長|主任|教諭|運転|清掃/.test(x)) job = x;
    });
    const j = guessJob(job);
    return { on: !dup, dup, 職員名: name, 職種名: j, 配置区分: placeOfJob(j), 担当クラス: guessClass(cls), 加算: '', 雇用形態: guessEmp(emp || job) };
  }).filter(Boolean);
}
async function staffCSVRead(files) {
  if (!files || !files.length) return;
  let rows = [];
  for (const f of files) rows = rows.concat(staffRowsFromTable(parseCSVText(decodeCSV(await f.arrayBuffer()))));
  rows.sort((a, b) => (a.dup ? 1 : 0) - (b.dup ? 1 : 0));   // まだ登録していない人を上に
  S.sheet.rows = rows; S.sheet.files = [...files].map(f => f.name);
  if (!rows.length) toast('職員名を読み取れませんでした');
  render();
}
function staffCSVPaste() {
  const t = (document.getElementById('scPaste') || {}).value || '';
  const table = t.split(/\r?\n/).filter(l => l.trim()).map(l => l.split(/\t|,/));
  S.sheet.rows = staffRowsFromTable(table); S.sheet.files = ['貼り付け'];
  if (!S.sheet.rows.length) toast('職員名を読み取れませんでした');
  render();
}
function staffCSVHTML() {
  const sh = S.sheet, rows = sh.rows;
  const head = `<div class="sheet-h"><h3>職員をまとめて登録</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>`;
  if (!rows) return head + `
    <div class="field"><label>CSVファイルを選ぶ（Shift_JIS・UTF-8どちらでも）</label>
      <input type="file" accept=".csv,text/csv" multiple onchange="staffCSVRead(this.files)" class="input"></div>
    <div class="note" style="margin-bottom:12px">「氏名」「職員名」「名前」などの列を自動で探します。「職種」「資格」「クラス」「雇用形態（常勤・パート）」の列があれば一緒に読み取ります。見出しの行がないときは1列目を名前として読みます。</div>
    <div class="field"><label>または、名前を貼り付け（1行に1人。Excelからのコピーも可）</label>
      <textarea class="input" id="scPaste" rows="6" placeholder="山田 花子&#10;佐藤 太郎	保育士	パート"></textarea></div>
    <button class="btn btn-ghost btn-block" onclick="staffCSVPaste()"><i class="ti ti-clipboard-text"></i>貼り付けた内容を読み取る</button>`;
  const P = PLACEMENTS_LIST();
  const n = rows.filter(r => r.on).length;
  const sel = (i, key, list) => `<select class="input" onchange="S.sheet.rows[${i}].${key}=this.value">${list.map(v => `<option ${v === rows[i][key] ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
  const txt = (i, key, ph) => `<input class="input" value="${esc(rows[i][key])}" placeholder="${ph || ''}" onchange="S.sheet.rows[${i}].${key}=this.value">`;
  const body = rows.map((r, i) => `<tr class="${r.on ? '' : 'sc-off'}">
      <td><input type="checkbox" ${r.on ? 'checked' : ''} onchange="S.sheet.rows[${i}].on=this.checked;render()"></td>
      <td>${txt(i, '職員名')}${r.dup ? '<div class="muted" style="font-size:11px">登録済み</div>' : ''}</td>
      <td>${jobSelect(`onchange="S.sheet.rows[${i}].職種名=this.value;S.sheet.rows[${i}].配置区分=placeOfJob(this.value);render()"`, rows[i].職種名)}</td><td>${classSelect(`onchange="S.sheet.rows[${i}].担当クラス=this.value"`, rows[i].担当クラス)}</td>
      <td><select class="input" onchange="S.sheet.rows[${i}].加算=this.value"><option value="">（なし）</option>${kasanList().map(k => `<option ${k === rows[i].加算 ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></td><td>${sel(i, '雇用形態', ['常勤', 'パート'])}</td></tr>`).join('');
  return head + `
    <div class="rp-inline" style="margin-bottom:8px"><b>${rows.length}人</b><span>（新しい人 ${rows.filter(r => !r.dup).length}人・登録済み ${rows.filter(r => r.dup).length}人）</span><span class="muted">${esc(sh.files.join('、'))}</span><span class="sh-spacer"></span>
      <button class="btn btn-ghost btn-sm" onclick="S.sheet.rows=null;render()">読み直す</button></div>
    <div class="note" style="margin-bottom:8px">職種はCSVの役職などから推測しています（クラス担任・統括・初任者などは保育士）。配置基準での数え方は職種から自動で決まります（保育補助・調理などは数えません）。加算に入る人は「加算」の列で選んでください（配置に数えなくなります。2つ以上ある人は、登録後に職員の編集画面で足せます）。違うところは直してください。すでに登録されている名前はチェックを外しています。権限は「職員」、パスワードは未設定で登録されます（あとで職員ごとに設定）。</div>
    <div class="tbl-wrap" style="max-height:52vh"><table class="rp-tbl sc-tbl"><thead><tr><th></th><th>職員名</th><th>職種</th><th>担当クラス</th><th>加算</th><th>雇用形態</th></tr></thead><tbody>${body}</tbody></table></div>
    <button class="btn btn-green btn-block" style="margin-top:12px" id="scSave" onclick="staffCSVSave()" ${n ? '' : 'disabled'}><i class="ti ti-check"></i>${n}人を登録する</button>`;
}
async function staffCSVSave() {
  const list = S.sheet.rows.filter(r => r.on && r.職員名.trim());
  if (!list.length) return;
  const btn = document.getElementById('scSave'); btn.disabled = true;
  let order = (S.boot.staff || []).reduce((m, s) => Math.max(m, Number(s.並び順) || 0), 0);
  let ok = 0;
  try {
    for (const r of list) {
      btn.innerHTML = `<i class="ti ti-loader"></i>登録中… ${ok + 1}/${list.length}`;
      const res = await StaffAPI.save({ 園: S.garden, 職員名: r.職員名.trim(), 職種名: r.職種名, 配置区分: r.加算 ? '加算職員' : r.配置区分, 担当クラス: r.担当クラス, 雇用形態: r.雇用形態, 権限: '職員', 並び順: String(++order) });
      if (r.加算 && res && res.id) await ShiftAPI.saveCond(res.id, { 加算: [r.加算] });
      ok++;
    }
    S.sheet = null; toast(`${ok}人を登録しました`);
  } catch (e) {
    handleError(e); toast(`${ok}人まで登録しました。残りはもう一度お試しください`);
    S.sheet.rows = S.sheet.rows.map(r => list.slice(0, ok).includes(r) ? Object.assign(r, { on: false, dup: true }) : r);
  }
  await loadBoot();
  render();
}

// 加算（児童育成協会）：一覧は園のルール、職員ごとの印は個人条件の「加算」に入れる
function kasanList() { return (ShiftRules.mergeRules(S.boot.rules).加算一覧 || []); }
function kasanChips(cur, onclickOf) {
  const list = kasanList().concat((cur || []).filter(k => !kasanList().includes(k)));
  if (!list.length) return '<span class="muted">加算の一覧が空です（ルール画面の「全体」で追加できます）</span>';
  return `<div class="chips">${list.map((k, i) => `<button type="button" class="chip chip-sm ${(cur || []).includes(k) ? 'on' : ''}" onclick="${onclickOf(i, k)}">${esc(k)}</button>`).join('')}</div>`;
}
function staffKasanToggle(btn, i) {
  const k = btn.textContent, a = S.sheet.kasan; const j = a.indexOf(k);
  j < 0 ? a.push(k) : a.splice(j, 1); btn.classList.toggle('on', j < 0);
  staffPlaceUpdate();
}
// 配置基準での数え方：加算に入る人は数えない。ほかは職種から
function staffPlaceNow(job) { return S.sheet && S.sheet.kasan && S.sheet.kasan.length ? '加算職員' : placeOfJob(job); }
function placeLabel(p) {
  return { 保育士: '保育士として数える', みなし保育士: '保育士とみなして数える（同じ時間帯に1名まで）', 子育て支援員: '保育従事者（子育て支援員）として数える', 加算職員: '数えない（加算に入る職員）' }[p] || '数えない';
}
function staffPlaceUpdate() {
  const el = document.getElementById('placeLabel'), j = document.getElementById('f_job');
  if (el && j) el.textContent = placeLabel(staffPlaceNow(j.value));
}
function staffPlaceText(s) {
  const k = (((S.boot.conds || {})[s.id] || {}).加算 || []).length;
  return k ? '加算（配置に数えない）' : ['保育士', 'みなし保育士', '子育て支援員'].includes(s.配置区分) ? s.配置区分 : '配置に数えない';
}
function openStaffSheet(id) {
  const s = id ? (S.boot.staff || []).find(x => x.id === id) : null;
  const kasan = ((id && (S.boot.conds || {})[id]) || {}).加算 || [];
  const leave = !!(((id && (S.boot.conds || {})[id]) || {}).休職);
  const c0 = (id && (S.boot.conds || {})[id]) || {};
  const kids = Object.assign({}, c0.子ども || {}), kidsOff = c0.子ども休む !== false;
  const hide = !!c0.表に出さない;
  S.sheet = { type: 'staff', sid: id || '', ...condState(id), kasan: kasan.slice(), kasan0: JSON.stringify(kasan), leave, leave0: leave, hide, hide0: hide, kids, kidsOff, kids0: JSON.stringify([kids, kidsOff]), s: s ? Object.assign({}, s) : { 園: S.garden, 配置区分: '保育士', 権限: '職員', 雇用形態: '常勤', 並び順: String((S.boot.staff || []).length + 1) } };
  render();
}

function staffSheetHTML() {
  const s = S.sheet.s;
  const C = S.boot.constants;
  const roles = C.ROLES.filter(r => r !== '管理者' || S.boot.me.権限 === '管理者');
  const sel = (id, list, val) => `<select class="input" id="${id}">${list.map(v => `<option ${v === val ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
  const isSelf = s.id === S.boot.me.id;
  return `<div class="sheet-h"><h3>${s.id ? '職員の編集' : '職員の追加'}</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="field"><label>職員名</label><input class="input" id="f_name" value="${esc(s.職員名)}" maxlength="30"></div>
    <div class="grid2">
      <div class="field"><label>職種</label>${jobSelect(`id="f_job" onchange="staffPlaceUpdate()"`, s.職種名 || '保育士')}</div>
      <div class="field"><label>配置基準での数え方（職種と加算から自動）</label><div class="place-label" id="placeLabel">${esc(placeLabel(staffPlaceNow(s.職種名 || '保育士')))}</div></div>
    </div>
    <label class="leave-check"><input type="checkbox" ${S.sheet.leave ? 'checked' : ''} onchange="S.sheet.leave=this.checked">
      <span><b>休職中</b>（産休・育休など）<br><span class="muted" style="font-size:12px">シフト表・希望の提出状況・ルールの「個人」に出しません。戻ってきたらチェックを外してください。</span></span></label>
    <label class="leave-check"><input type="checkbox" ${S.sheet.hide ? 'checked' : ''} onchange="S.sheet.hide=this.checked">
      <span><b>シフト表に出さない</b>（ほかの現場に出勤している など）<br><span class="muted" style="font-size:12px">この園のシフト表と、人数の判定・自動作成に入れません。希望の提出はこれまでどおりできます。シフト表の「表示する職員」からも切りかえられます。</span></span></label>
    <div class="field kasan-field"><label>加算（あてはまるものをすべて）</label>${kasanChips(S.sheet.kasan, (i) => `staffKasanToggle(this, ${i})`)}
      <div class="note" style="margin-top:4px"><b>加算に入る職員は、配置基準の人数に数えません。</b>シフト表の判定・自動作成でも、保育従事者として数えずに組みます。</div></div>
    ${staffKidsHTML()}
    <div class="grid2">
      <div class="field"><label>担当クラス</label>${classSelect('id="f_class"', s.担当クラス)}</div>
      <div class="field"><label>雇用形態</label>${sel('f_emp', ['常勤', 'パート'], s.雇用形態)}</div>
      <div class="field"><label>権限</label>${isSelf ? `<input class="input" value="${esc(s.権限)}" disabled><input type="hidden" id="f_role" value="${esc(s.権限)}">` : sel('f_role', roles, s.権限)}</div>
      <div class="field"><label>並び順</label><input class="input" id="f_order" type="number" inputmode="numeric" value="${esc(s.並び順)}"></div>
    </div>
    <div class="staff-cond-h"><i class="ti ti-list-check"></i>シフトの条件<span class="muted">（自動作成とチェックに使います。なければ空欄のまま）</span></div>
    ${condFieldsHTML()}
    ${s.id ? '' : '<div class="note" style="margin-bottom:8px">保存すると、この職員の初期パスワードが画面に出ます。</div>'}
    <div class="note" style="margin-bottom:12px">配置基準での数え方：保育士は保育士、看護師・准看護師・みなし保育士は同じ時間帯に1名まで保育士とみなして数え（2人目からは数えません）、子育て支援員は保育従事者として数えます。保育補助・栄養士・調理師・調理補助・補助・雑務・事務員・園長と、加算に入る職員は数えません。<br>権限：「作成者」は希望一覧・職員・設定を操作できます。</div>
    <button class="btn btn-green btn-block" id="staffSave" onclick="saveStaffForm()"><i class="ti ti-check"></i>保存</button>
    ${s.id ? `<div class="btn-row" style="margin-top:10px">
      <button class="btn btn-ghost" style="flex:1" onclick="resetStaffPin()"><i class="ti ti-key"></i>${isSelf ? '自分のパスワードを変更' : '初期パスワードを発行（リセット）'}</button>
      ${isSelf ? '' : `<button class="btn btn-danger" style="flex:1" onclick="deleteStaffForm()"><i class="ti ti-trash"></i>削除</button>`}
    </div>` : ''}`;
}

// 条件のボタンを押すと画面を描き直すので、その前に入力中の値を S.sheet に写しておく
function syncStaffForm() {
  const s = S.sheet.s, v = id => { const el = document.getElementById(id); return el ? el.value : undefined; };
  [['f_name', '職員名'], ['f_job', '職種名'], ['f_class', '担当クラス'], ['f_emp', '雇用形態'], ['f_role', '権限'], ['f_order', '並び順']].forEach(([id, k]) => { const x = v(id); if (x !== undefined) s[k] = x; });
}
async function saveStaffForm() {
  const s = S.sheet.s;
  const v = id => ($('#' + id) || {}).value;
  const body = {
    id: s.id || undefined, 園: s.園 || S.garden, 職員名: (v('f_name') || '').trim(), 職種名: v('f_job'), 配置区分: staffPlaceNow(v('f_job')),
    担当クラス: v('f_class'), 雇用形態: v('f_emp'), 権限: v('f_role'), 並び順: v('f_order'),
  };
  if (!body.職員名) { toast('職員名を入力してください'); return; }
  $('#staffSave').disabled = true;
  try {
    const res = await StaffAPI.save(body);
    const sid = s.id || (res && res.id);
    const kidsNow = cleanKids(S.sheet.kids);
    const c = readCondForm();
    if (sid) {
      if (S.sheet.kasan.length) c.加算 = S.sheet.kasan.slice(); else delete c.加算;
      if (S.sheet.leave) c.休職 = true; else delete c.休職;
      if (S.sheet.hide) c.表に出さない = true; else delete c.表に出さない;
      if (kidsNow) { c.子ども = kidsNow; if (S.sheet.kidsOff) delete c.子ども休む; else c.子ども休む = false; } else { delete c.子ども; delete c.子ども休む; }
      await saveCondData(sid, c, S.sheet.wdr, S.sheet.wdr0, JSON.stringify(c) !== S.sheet.c0);
    }
    S.sheet = null; toast('保存しました');
    if (s.id) await loadBoot(); else await issuePins([sid]);
  } catch (e) { handleError(e); const b = $('#staffSave'); if (b) b.disabled = false; }
}

// 園に通っている、職員自身の子ども（年齢区分ごとの人数）。親の退勤と一緒に降園する分を、配置の計算で減らす
function cleanKids(k) {
  const o = {};
  ShiftRules.AGE_GROUPS.forEach(a => { const n = Math.max(0, Math.floor(Number((k || {})[a]) || 0)); if (n) o[a] = n; });
  return Object.keys(o).length ? o : null;
}
function staffKidsHTML() {
  const k = S.sheet.kids || {};
  return `<div class="field kids-field"><label>園に通っている自分の子ども（いなければ空欄）</label>
    <div class="kids-row">${ShiftRules.AGE_GROUPS.map(a => `<label class="kids-in"><span>${esc(a)}</span><input class="input" type="number" min="0" max="9" inputmode="numeric" value="${esc(k[a] || '')}" placeholder="0" oninput="S.sheet.kids['${a}']=this.value"><span>人</span></label>`).join('')}</div>
    <label class="kids-off"><input type="checkbox" ${S.sheet.kidsOff ? 'checked' : ''} onchange="S.sheet.kidsOff=this.checked"> この職員が休みの日は、子どもも休む</label>
    <div class="note" style="margin-top:4px">シフトの判定・自動作成で、<b>この職員が退勤した時間から、子どもも一緒に降園した</b>として園児数を減らして計算します（職員がギリギリの日に役立ちます）。</div></div>`;
}

async function resetStaffPin() {
  const s = S.sheet.s;
  if (s.id === S.boot.me.id) { openPinSheet(); return; }
  if (!confirm(`${s.職員名} さんに、新しい初期パスワードを発行します。\n今のパスワードは使えなくなり、ログイン中の端末もログアウトします。よろしいですか？`)) return;
  if (S.issuing) return;
  S.issuing = true;
  try { await issuePins([s.id]); } catch (e) { handleError(e); }
  S.issuing = false;
}

async function deleteStaffForm() {
  const s = S.sheet.s;
  if (!confirm(`${s.職員名} さんを削除しますか？（ログインできなくなります。提出済みの希望はスプレッドシートに残ります）`)) return;
  try { await StaffAPI.delete(s.id); S.sheet = null; toast('削除しました'); await loadBoot(); }
  catch (e) { handleError(e); }
}

// ============================================================
//  設定
// ============================================================
// カレンダーの週の始まり（0=日曜、1=月曜）。端末ごとに保存
function weekStart() { return localStorage.getItem('shift_week_start') === '1' ? 1 : 0; }
function setWeekStart(v) { localStorage.setItem('shift_week_start', String(v)); render(); toast(v ? '月曜はじまりにしました' : '日曜はじまりにしました'); }

// アプリの色（端末ごと）。色の中身は themes.js
function setAppTheme(v) {
  localStorage.setItem('shift_theme', v || 'none');   // 「いつもの色」は 'none'（何もないとクレヨンになる）
  applyTheme(v); render();
  toast(v ? `「${(THEMES.find(t => t.id === v) || {}).name}」の色にしました` : 'いつもの色に戻しました');
}
function settingsHTML() {
  const me = S.boot.me;
  let html = `<div class="page-narrow">
    <div class="section"><div class="section-title"><i class="ti ti-user"></i>自分</div></div>
    <div class="card">
      <div class="row"><div class="row-main"><div class="row-title">${esc(me.職員名)}</div><div class="row-sub">${esc(me.園)}・${esc(me.権限)}</div></div></div>
      <div class="row tap" onclick="openPinSheet()"><div class="row-main"><div class="row-title">パスワードを変更する</div></div><i class="ti ti-chevron-right" style="color:var(--tx3)"></i></div>
      <div class="row"><div class="row-main"><div class="row-title">カレンダーの週の始まり</div><div class="row-sub">この端末だけの設定です</div></div>
        <div class="seg">${[[0, '日曜'], [1, '月曜']].map(([v, l]) => `<button class="chip ${weekStart() === v ? 'on' : ''}" onclick="setWeekStart(${v})">${l}</button>`).join('')}</div></div>
      <div class="row" style="border-bottom:none"><div class="row-main"><div class="row-title">アプリの色</div><div class="row-sub">この端末だけの設定です。いつでも「いつもの色」に戻せます</div></div></div>
      <div class="theme-grid">${THEMES.map(t => `<button class="theme-btn ${appTheme() === t.id ? 'on' : ''}" onclick="setAppTheme('${t.id}')"><span class="theme-sw">${t.sw.map(c => `<i style="background:${c}"></i>`).join('')}</span>${esc(t.name)}</button>`).join('')}</div>
      <div class="row tap" onclick="doLogout()"><div class="row-main"><div class="row-title" style="color:var(--rd)">ログアウト</div></div><i class="ti ti-logout" style="color:var(--rd)"></i></div>
    </div>`;

  if (isCreator()) {
    html += `<div class="section"><div class="section-title"><i class="ti ti-calendar-cog"></i>月の設定（${esc(S.garden)}）</div></div>
      <div class="card"><div class="row tap" onclick="go('months')"><div class="row-main"><div class="row-title">公休数・状態・希望の締切日</div>
        <div class="row-sub">左のメニュー（スマホは下のタブ）の「月の設定」から開けます</div></div><i class="ti ti-chevron-right" style="color:var(--tx3)"></i></div></div>

      <div class="section"><div class="section-title"><i class="ti ti-adjustments"></i>シフト作成ルール（${esc(S.garden)}）</div></div>
      <div class="card"><div class="row tap" onclick="go('rules')"><div class="row-main"><div class="row-title">開所時間・配置基準・早番遅番・休憩・園児数・細かいルール</div>
        <div class="row-sub">${S.boot.rules ? '設定済み' : '初期値（たの津の勤務表をもとにした値）'}</div></div><i class="ti ti-chevron-right" style="color:var(--tx3)"></i></div></div>
      <div class="note" style="padding:0 14px 4px">職員ごとの条件（入れる番・固定休・労働時間など）は、「職員」で名前を押すと開く画面の下の「シフトの条件」で設定します。</div>

      <div class="section"><div class="section-title"><i class="ti ti-shield-lock"></i>権限のちがい</div></div>
      <div class="card role-help">
        <div class="row"><div class="row-main"><div class="row-title">職員</div><div class="row-sub">希望提出（自分の希望の入力と、確定した自分のシフトを見る）と、設定（パスワードの変更・週の始まり・アプリの色）だけ使えます。ほかの職員の希望・シフト・個人条件は見られません。<br><b>見られる園：自分の園だけ</b></div></div></div>
        <div class="row"><div class="row-main"><div class="row-title">作成者</div><div class="row-sub">メニュー（月の設定・希望提出・シフト表・職員・ルール・設定）をすべて使えます。<br><b>見られる園：自分の園だけ</b>（ほかの園のデータは見られません）。<b>各園の園長・主任におすすめ</b></div></div></div>
        <div class="row"><div class="row-main"><div class="row-title">管理者</div><div class="row-sub">作成者のできることに加えて、ほかの人を管理者にしたり、管理者のパスワードをリセットしたり、管理者を削除したりできます。<br><b>見られる園：4園すべて</b>（右上で園を切りかえ）。全体を管理する人だけにしてください</div></div></div>
      </div>
      <div class="note" style="padding:0 14px 4px">権限は、職員タブで各職員を開いて変えられます。</div>`;

    html += `<div class="section"><div class="section-title"><i class="ti ti-clock"></i>勤務パターン（${esc(S.garden)}）</div></div>
      <div class="card"><div class="row tap" onclick="go('rules')"><div class="row-main"><div class="row-title">番の時間（1番〜・休・×・有 など）</div>
        <div class="row-sub">「ルール」のいちばん上の「勤務パターン」で追加・変更できます</div></div><i class="ti ti-chevron-right" style="color:var(--tx3)"></i></div></div>
`;
  }
  if (USE_MOCK) {
    html += `<div class="section"><button class="btn btn-ghost btn-sm" onclick="if(confirm('テストデータを初期状態に戻しますか？')){MockBackend.reset();doLocalLogout()}"><i class="ti ti-refresh"></i>テストデータを初期化</button></div>`;
  }
  return html + '</div>';
}

// ---------- PIN変更 ----------
function openPinSheet() { S.sheet = { type: 'pin' }; render(); }
function pinSheetHTML() {
  const first = S.sheet.first;
  if (first) return `<div class="sheet-h"><h3>はじめに、自分のパスワードを決めてください</h3></div>
    <div class="note" style="margin-bottom:10px">今入れたパスワードは今回だけ使います。次回からは、ここで決めた番号でログインします。</div>
    <input type="hidden" id="p_old" value="${esc(S.sheet.old)}">
    <div class="field"><label>新しいパスワード（4〜8桁の数字）</label><input class="input pin-input" id="p_new" type="password" inputmode="numeric" maxlength="8"></div>
    <div class="field"><label>新しいパスワード（確認）</label><input class="input pin-input" id="p_new2" type="password" inputmode="numeric" maxlength="8"></div>
    <div class="note" style="margin-bottom:12px">誕生日や「1234」など、他の人に推測されやすい番号は避けてください。忘れたときは、主任・園長にリセットしてもらってください。</div>
    <button class="btn btn-green btn-block" id="pinSave" onclick="savePin()"><i class="ti ti-check"></i>パスワードを変更して進む</button>`;
  return `<div class="sheet-h"><h3>パスワードの変更</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="field"><label>今のパスワード</label><input class="input pin-input" id="p_old" type="password" inputmode="numeric" maxlength="8"></div>
    <div class="field"><label>新しいパスワード（4〜8桁の数字）</label><input class="input pin-input" id="p_new" type="password" inputmode="numeric" maxlength="8"></div>
    <div class="field"><label>新しいパスワード（確認）</label><input class="input pin-input" id="p_new2" type="password" inputmode="numeric" maxlength="8"></div>
    <div class="note" style="margin-bottom:12px">誕生日や「1234」など、他の人に推測されやすい番号は避けてください。</div>
    <button class="btn btn-green btn-block" id="pinSave" onclick="savePin()"><i class="ti ti-check"></i>変更する</button>`;
}
async function savePin() {
  const o = $('#p_old').value, n = $('#p_new').value, n2 = $('#p_new2').value;
  if (!/^\d{4,8}$/.test(n)) { toast('新しいパスワードは4〜8桁の数字にしてください'); return; }
  if (n !== n2) { toast('確認用のパスワードが一致しません'); return; }
  $('#pinSave').disabled = true;
  const first = S.sheet.first;
  try { await AuthAPI.changePin(o, n); S.sheet = null; toast('パスワードを変更しました'); if (first) await loadBoot(); else render(); }
  catch (e) { handleError(e); const b = $('#pinSave'); if (b) b.disabled = false; }
}

// ---------- 月の設定 ----------
// 月の設定の画面（左のメニュー「月の設定」。作成者だけ）
// 年月を足し引き（'2027-01', 1 → '2027-02'）
function ymAdd(ym, k) { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + k, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
function ymNow(k) { const d = new Date(); return ymAdd(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'), k || 0); }
function fyOf(ym) { const [y, m] = ym.split('-').map(Number); return m >= 4 ? y : y - 1; }
// 月の行（まだ作っていない月は「準備中」の空の行として出す。入力したときに作る）
function monthOf(ym) { return S.boot.months.find(x => x.年月 === ym) || { 年月: ym, 公休数: '', 状態: '準備中', 希望締切: '', _virtual: true }; }
// 月の設定：年度ごとに4月〜3月の12か月を表で出す
function monthsHTML() {
  if (!S.monthFY) S.monthFY = fyOf(ymNow(1));
  const fy = S.monthFY, cur = ymNow(0);
  const months = Array.from({ length: 12 }, (_, i) => monthOf(ymAdd(fy + '-04', i)));
  const st = S.boot.constants.MONTH_STATES;
  const row = m => `<tr class="${m.年月 === cur ? 'mt-cur' : ''}"><th class="mt-ym">${ymLabel(m.年月)}</th>
      <td><span class="mt-kyu"><input class="input" type="number" inputmode="numeric" min="0" max="31" value="${esc(m.公休数)}" onchange="saveMonthCell('${m.年月}','公休数',this.value)">日</span></td>
      <td><select class="input mt-st st-${esc(m.状態)}" onchange="setMonthState('${m.年月}',this.value)">${st.map(s => `<option value="${s}" ${s === m.状態 ? 'selected' : ''}>${stateLabel(s)}</option>`).join('')}</select></td>
      <td><input class="input" id="dl_${m.年月}" type="date" value="${esc(m.希望締切)}" onchange="saveMonthCell('${m.年月}','希望締切',this.value)"></td></tr>`;
  return `<div class="page-narrow"><div class="section" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <div class="section-title" style="margin:0"><i class="ti ti-calendar-cog"></i>月の設定（${esc(S.garden)}）</div>
        <div class="fy-sw"><button class="icon-btn" title="前の年度" onclick="S.monthFY--;render()"><i class="ti ti-chevron-left"></i></button><b>${fy}年度</b><button class="icon-btn" title="次の年度" onclick="S.monthFY++;render()"><i class="ti ti-chevron-right"></i></button></div></div>
      <div class="card"><div class="mtbl-wrap"><table class="mtbl"><thead><tr><th>月</th><th>公休数<span class="mt-sub">4園共通</span></th><th>状態</th><th>希望の締切日</th></tr></thead>
        <tbody>${months.map(row).join('')}</tbody></table></div></div>
      <div class="note" style="padding:0 14px 4px">${fy}年4月〜${fy + 1}年3月の1年度分です。入力すると、すぐ保存されます。<br>
        公休数は4園共通です。変えると、ほかの園の同じ月も同じ数になります。<br>
        希望の受付は、左のメニューの「希望受付開始」から始めると分かりやすいです。<br>
        状態：準備中＝職員には見えない／希望受付中＝職員が希望を出せる／作成中＝希望を締め切る（作成者は代理入力できます）／確定・公開＝職員が自分のシフトを見られる。<br>
        締切日は、その日の23:59まで提出できます。空欄なら締切なしです。</div></div>`;
}
// 希望受付開始：受付の月をひと月だけ出す。その月の前の月の1日の1週間前から出す
//   （例：1月の分は 11/24 から。行事入力などの準備を早めにできるように）
function reqOpenTarget() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const next1 = new Date(d.getFullYear(), d.getMonth() + 1, 1);   // 来月1日
  return (next1 - d) / 86400000 <= 7 ? ymNow(2) : ymNow(1);
}
function reqOpenHTML() {
  const list = [monthOf(reqOpenTarget())];

  const card = m => {
    const mo = Number(m.年月.slice(5)) + '月';
    let act;
    if (m.状態 === '準備中') act = `<button class="btn btn-primary btn-block ro-go" onclick="openROpen('${m.年月}')"><i class="ti ti-player-play"></i>${mo}の希望受付を始める</button>`;
    else if (m.状態 === '希望受付中') act = `<div class="alert alert-info" style="margin:0"><i class="ti ti-inbox"></i><div>受付中です。職員が希望を出せます。</div></div>
        <div class="ro-btns"><button class="btn btn-ghost btn-sm" onclick="S.req.month='${m.年月}';S.ov.month='${m.年月}';go('request')"><i class="ti ti-list-check"></i>提出状況を見る</button>
        <button class="btn btn-ghost btn-sm" onclick="openROpen('${m.年月}')"><i class="ti ti-calendar-event"></i>行事を直す</button>
        <button class="btn btn-ghost btn-sm" onclick="setMonthState('${m.年月}','作成中')"><i class="ti ti-lock"></i>受付を締め切る</button></div>`;
    else act = `<div class="muted">受付は終わっています（${esc(stateLabel(m.状態))}）。</div>`;
    return `<div class="card card-pad ro-card"><div class="ro-h"><b>${ymLabel(m.年月)}</b><span class="badge ${STATE_BADGE[m.状態] || 'b-prep'}">${esc(stateLabel(m.状態))}</span></div>
      <div class="ro-f"><div class="field"><label>公休数（4園共通）</label><span class="mt-kyu"><input class="input" id="kyu_${m.年月}" type="number" inputmode="numeric" min="0" max="31" value="${esc(m.公休数)}" onchange="saveMonthCell('${m.年月}','公休数',this.value)">日</span></div>
        <div class="field"><label>希望の締切日</label><input class="input" id="dl_${m.年月}" type="date" value="${esc(m.希望締切)}" onchange="saveMonthCell('${m.年月}','希望締切',this.value)"></div></div>
      ${act}</div>`;
  };
  return `<div class="page-narrow"><div class="section"><div class="section-title" style="margin:0"><i class="ti ti-calendar-plus"></i>希望受付開始（${esc(S.garden)}）</div></div>
    ${list.map(card).join('')}
    <div class="note" style="padding:0 14px 4px">「希望受付を始める」を押すと、公休数・締切日・行事をまとめて入れてから受付を始められます。行事はシフト表の「行事」の行にも入り、職員も希望を出すときに見られます。<br>
      受付を始めたあと、職員へのお願いの文（Chatwork用）をコピーできます。</div></div>`;
}
// 希望受付を始める画面：①公休数と締切日 ②行事（カレンダーで日を選んで入れる。シフト表の行事と同じ）③受付開始 → 依頼文
function openROpen(ym) {
  const m = monthOf(ym);
  S.sheet = { type: 'ropen', ym, days: [], kyu: m.公休数 || '', dl: m.希望締切 || '', done: false };
  render();
}
function ropenSync() {
  const sh = S.sheet; if (!sh || sh.type !== 'ropen') return;
  const k = document.getElementById('ro_kyu'), d = document.getElementById('ro_dl');
  if (k) sh.kyu = k.value; if (d) sh.dl = d.value;
}
function ropenSheetHTML() {
  const sh = S.sheet, ym = sh.ym, m = monthOf(ym), mo = Number(ym.slice(5)) + '月';
  const head = `<div class="sheet-h"><h3>${ymLabel(ym)}の希望受付${m.状態 === '準備中' || sh.done ? 'を始める' : '（行事を直す）'}</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>`;
  if (sh.done) return head + `<div class="alert alert-info"><i class="ti ti-circle-check"></i><div>${mo}の希望受付を始めました。職員が希望を出せます。</div></div>
    <button class="btn btn-green btn-block" onclick="ropenMsg()"><i class="ti ti-message"></i>職員へのお願いの文（Chatwork用）を開く</button>
    <button class="btn btn-ghost btn-block" style="margin-top:8px" onclick="closeSheet()">閉じる</button>`;
  const [y, mm] = ym.split('-').map(Number), first = new Date(y, mm - 1, 1).getDay(), n = new Date(y, mm, 0).getDate();
  const ev = eventMap(), sel = sh.days;
  const cells = Array.from({ length: first }, () => '<div></div>').concat(Array.from({ length: n }, (_, i) => {
    const ds = `${ym}-${String(i + 1).padStart(2, '0')}`, w = (first + i) % 7;
    return `<button class="ro-day ${w === 0 ? 'sun' : w === 6 ? 'sat' : ''} ${sel.includes(ds) ? 'on' : ''}" onclick="ropenDay('${ds}')"><span class="ro-dn">${i + 1}</span>${eventLines(ev[ds]).map(x => `<span class="ro-ev">${esc(x)}</span>`).join('')}</button>`;
  })).join('');
  const bar = sel.length ? `<div class="ro-evbar"><div class="muted" style="margin-bottom:6px">選んだ日：${sel.slice().sort().map(ds => fmtMD(ds)).join('、')}（押すと入れる／もう一度押すと外す）</div>
      <div class="chips">${eventButtons().map((x, i) => { const on = sel.every(ds => eventLines(ev[ds]).includes(x)); return `<button class="chip ${on ? 'on' : ''}" onclick="ropenToggleEv(${i})">${esc(x)}</button>`; }).join('')}</div>
      <div class="ro-evadd"><input class="input" id="ro_evtxt" maxlength="20" placeholder="ほかの行事（例：誕生日会）" onkeydown="if(event.key==='Enter'){event.preventDefault();ropenAddText()}">
        <button class="btn btn-ghost btn-sm" onclick="ropenAddText()"><i class="ti ti-plus"></i>入れる</button>
        <button class="btn btn-ghost btn-sm" onclick="ropenClearEv()"><i class="ti ti-eraser"></i>選んだ日の行事を消す</button>
        <button class="btn btn-ghost btn-sm" onclick="ropenSync();S.sheet.days=[];render()">選ぶのをやめる</button></div></div>`
    : `<div class="note" style="margin-top:6px">日にちを押して選ぶと（いくつでも選べます）、行事を入れられます。</div>`;
  return head + `<div class="ro-step"><span class="ro-n">1</span>公休数と締切日</div>
    <div class="ro-f"><div class="field"><label>公休数（4園共通）</label><span class="mt-kyu"><input class="input" id="ro_kyu" type="number" inputmode="numeric" min="0" max="31" value="${esc(sh.kyu)}">日</span></div>
      <div class="field"><label>希望の締切日</label><input class="input" id="ro_dl" type="date" value="${esc(sh.dl)}"></div></div>
    <div class="ro-step"><span class="ro-n">2</span>行事<span class="muted" style="font-weight:400;font-size:12px">（シフト表の「行事」の行にも入ります。入れるとすぐ保存）</span></div>
    <div class="ro-cal">${WD_S.map((w, i) => `<div class="ro-wd ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('')}${cells}</div>
    ${bar}
    <div class="ro-step"><span class="ro-n">3</span>${m.状態 === '準備中' ? '受付を始める' : '保存'}</div>
    ${m.状態 === '準備中'
      ? `<button class="btn btn-primary btn-block" id="ropenGo" onclick="ropenGo()"><i class="ti ti-player-play"></i>この内容で${mo}の希望受付を始める</button>`
      : `<button class="btn btn-green btn-block" id="ropenGo" onclick="ropenGo()"><i class="ti ti-check"></i>公休数・締切日を保存して閉じる</button>`}`;
}
function ropenDay(ds) { ropenSync(); const a = S.sheet.days, i = a.indexOf(ds); i < 0 ? a.push(ds) : a.splice(i, 1); render(); }
async function ropenSetEvents(fn, msg) {
  ropenSync();
  const map = Object.assign({}, eventMap());
  S.sheet.days.forEach(ds => { const l = fn(eventLines(map[ds])); if (l.length) map[ds] = l.join('\n'); else delete map[ds]; });
  await saveRulesPatch({ 行事: map }, msg);
}
function ropenToggleEv(i) {
  const name = eventButtons()[i], ev = eventMap(); if (!name) return;
  const all = S.sheet.days.every(ds => eventLines(ev[ds]).includes(name));
  ropenSetEvents(l => all ? l.filter(x => x !== name) : (l.includes(name) ? l : l.concat(name)), all ? `「${name}」を外しました` : `「${name}」を入れました`);
}
function ropenAddText() {
  const t = document.getElementById('ro_evtxt'), v = (t ? t.value : '').trim(); if (!v) return;
  ropenSetEvents(l => l.includes(v) ? l : l.concat(v), `「${v}」を入れました`);
}
function ropenClearEv() {
  if (!confirm('選んだ日の行事を消しますか？')) return;
  ropenSetEvents(() => [], '行事を消しました');
}
async function ropenGo() {
  ropenSync();
  const sh = S.sheet, ym = sh.ym, m = monthOf(ym), start = m.状態 === '準備中';
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  if (start && !sh.kyu && !confirm(`${ymLabel(ym)}の公休数がまだ入っていません。このまま受付を始めますか？`)) return;
  if (start && sh.dl && sh.dl < today && !confirm('締切日が今日より前です。このままでは職員は希望を出せません。このまま始めますか？')) return;
  const b = document.getElementById('ropenGo'); if (b) b.disabled = true;
  try {
    const state = start ? '希望受付中' : m.状態;
    const r = await MonthAPI.save({ 園: S.garden, 年月: ym, 公休数: sh.kyu, 状態: state, 希望締切: sh.dl });
    Object.assign(m, { 公休数: sh.kyu || (r && r.公休数) || '', 希望締切: sh.dl, 状態: state });
    if (m._virtual) { delete m._virtual; m.id = r.id; m.園 = S.garden; S.boot.months.push(m); S.boot.months.sort((a, c) => a.年月 < c.年月 ? 1 : -1); }
    const shm = SH.data && SH.data.month && SH.data.month.年月 === ym ? SH.data.month : null;
    if (shm) Object.assign(shm, { 公休数: m.公休数, 希望締切: m.希望締切, 状態: m.状態 });
    if (start) { if (!S.req.dirty) S.req.month = ym; S.ov.month = ym; sh.done = true; toast(`${Number(ym.slice(5))}月の希望受付を始めました`); }
    else { S.sheet = null; toast('保存しました'); }
  } catch (e) { handleError(e); if (b) b.disabled = false; return; }
  render();
}
async function ropenMsg() { S.ov.month = S.sheet.ym; S.sheet = null; await loadOverview(); openRequestMsg(); }
// 来月・再来月の月がなければ作る（準備中）。公休数は、ほかの園で入っていればそれを写す（GAS側）
async function ensureMonths() {
  const have = new Set(S.boot.months.map(m => m.年月)), d = new Date();
  for (let k = 1; k <= 2; k++) {
    const x = new Date(d.getFullYear(), d.getMonth() + k, 1);
    const ym = x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0');
    if (have.has(ym)) continue;
    const r = await MonthAPI.save({ 園: S.garden, 年月: ym, 公休数: '', 状態: '準備中', 希望締切: '' });
    S.boot.months.push({ id: r.id, 園: S.garden, 年月: ym, 公休数: r.公休数 || '', 状態: '準備中', 希望締切: '' });
  }
  S.boot.months.sort((a, b) => a.年月 < b.年月 ? 1 : -1);
}
// 月の一覧の表で、公休数・締切日を変えたらすぐ保存
async function saveMonthCell(ym, key, val) {
  const m = monthOf(ym);
  const body = { 園: S.garden, 年月: ym, 公休数: m.公休数, 状態: m.状態, 希望締切: m.希望締切 };
  body[key] = val;
  try {
    const r = await MonthAPI.save(body);
    m[key] = val;
    if (m._virtual) { delete m._virtual; m.id = r.id; m.園 = S.garden; if (key !== '公休数' && r.公休数) m.公休数 = r.公休数; S.boot.months.push(m); S.boot.months.sort((a, b) => a.年月 < b.年月 ? 1 : -1); if (r.公休数 && key !== '公休数') render(); }
    const shm = SH.data && SH.data.month && SH.data.month.年月 === ym ? SH.data.month : null;
    if (shm) shm[key] = val;
    toast(key === '公休数' ? `${ymLabel(ym)}の公休数を保存しました（4園共通）` : `${ymLabel(ym)}の締切日を保存しました`);
  } catch (e) { handleError(e); render(); }
}

// 月の状態：4つの段階を並べて、今の段階に色。「次へ」で1つ進める、段階を押すとそこへ変える
const STATE_INFO = {
  '準備中': '職員には、この月が見えなくなります。',
  '希望受付中': '職員が希望を出せる・直せるようになります。',
  '作成中': '希望を締め切ります。職員は希望を出せない・直せなくなります。',
  '確定': '職員が自分のシフトを見られるようになります（公開）。',
};
function monthStepHTML(m) {
  const st = S.boot.constants.MONTH_STATES, idx = st.indexOf(m.状態);
  const steps = st.map((s, i) => `<button class="ms ${i < idx ? 'done' : i === idx ? 'cur' : ''}" onclick="event.stopPropagation();setMonthState('${m.年月}','${s}')" title="${esc(STATE_INFO[s])}">${i < idx ? '<i class="ti ti-check"></i>' : ''}${stateLabel(s)}</button>`).join('<i class="ti ti-chevron-right ms-ar"></i>');
  const next = idx >= 0 && idx < st.length - 1 ? st[idx + 1] : '';
  return `<div class="mstep">${steps}${next ? `<button class="btn btn-green btn-sm ms-next" onclick="event.stopPropagation();setMonthState('${m.年月}','${next}')">次へ：${stateLabel(next)}にする<i class="ti ti-arrow-right"></i></button>` : ''}</div>`;
}
async function setMonthState(ym, state) {
  const m = monthOf(ym);
  if (m.状態 === state) return;
  const shm = SH.data && SH.data.month && SH.data.month.年月 === ym ? SH.data.month : null;
  if (state === '確定' && shm && SH.dirty) { toast('先にシフトを保存してください'); return; }
  const back = m.状態 === '確定';   // 公開した月を戻すとき
  if (!confirm(`${ymLabel(ym)}を「${stateLabel(state)}」に${back ? '戻' : ''}します。\n${STATE_INFO[state]}` + (back ? '\n\n職員は、発表したシフトを見られなくなります。\n「確定・公開」後の修正は、このまま（戻さずに）「実際のシフト（実績）」に入れてください。\n\nそれでも戻しますか？' : ''))) { render(); return; }
  try {
    const r = await MonthAPI.save({ 園: S.garden, 年月: ym, 公休数: m.公休数, 状態: state, 希望締切: m.希望締切 });
    if (r && r.公休数) m.公休数 = r.公休数;
    m.状態 = state; if (shm) shm.状態 = state;
    if (m._virtual) { delete m._virtual; m.園 = S.garden; S.boot.months.push(m); S.boot.months.sort((a, b) => a.年月 < b.年月 ? 1 : -1); }
    toast(`「${stateLabel(state)}」にしました`);
    if (back) await markPublished(ym);
    if (shm && state === '作成中') autoFillCells();
    // 公開したら、このあと直す表（実績）に切りかえる
    if (shm && state === '確定' && S.nav === 'shift' && SH.kind !== '実績') { SH.kind = '実績'; await loadShift(); toast('「確定・公開」にしました。このあとの変更は「実際のシフト（実績）」に入れてください'); }
  } catch (e) { handleError(e); render(); return; }
  render();
  // 希望受付中にしたのに締切日を過ぎている：職員は入力できないので、締切日を延ばすか聞いて「月の設定」を開く
  if (state === '希望受付中' && m.希望締切) {
    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    if (m.希望締切 < today) {
      const [, mo, d] = m.希望締切.split('-').map(Number);
      if (confirm(`希望の締切日（${mo}月${d}日）を過ぎているので、このままでは職員は希望を入力できません。\n締切日を延ばしますか？`)) {
        if (S.nav !== 'months' && S.nav !== 'reqopen') openMonthSheet(ym);
        setTimeout(() => { const el = document.getElementById(S.nav === 'months' || S.nav === 'reqopen' ? 'dl_' + ym : 'm_dl'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } }, 100);
      }
    }
  }
}

function openMonthSheet(ym) {
  let m = ym ? S.boot.months.find(x => x.年月 === ym) : null;
  if (!m) {
    const latest = S.boot.months.map(x => x.年月).sort().pop();
    let next;
    if (latest) { const [y, mo] = latest.split('-').map(Number); const d = new Date(y, mo, 1); next = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
    else { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1); next = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
    m = { 年月: next, 公休数: '', 状態: '希望受付中', 希望締切: '', _new: true };
  }
  S.sheet = { type: 'month', m: Object.assign({}, m) };
  render();
}
function monthSheetHTML() {
  const m = S.sheet.m;
  return `<div class="sheet-h"><h3>${m._new ? '月の追加' : ymLabel(m.年月) + 'の設定'}</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="grid2">
      <div class="field"><label>年月</label><input class="input" id="m_ym" type="month" value="${esc(m.年月)}" ${m._new ? '' : 'disabled'}></div>
      <div class="field"><label>公休数（日）</label><input class="input" id="m_kyu" type="number" inputmode="numeric" min="0" max="31" value="${esc(m.公休数)}"></div>
      <div class="field"><label>状態</label><select class="input" id="m_state">${S.boot.constants.MONTH_STATES.map(s => `<option value="${s}" ${s === m.状態 ? 'selected' : ''}>${stateLabel(s)}</option>`).join('')}</select></div>
      <div class="field"><label>希望の締切日</label><input class="input" id="m_dl" type="date" value="${esc(m.希望締切)}"></div>
    </div>
    <div class="note" style="margin-bottom:12px">締切日は、その日の23:59まで提出できます。空欄なら締切なし（状態で管理）です。</div>
    <button class="btn btn-green btn-block" id="monthSave" onclick="saveMonthForm()"><i class="ti ti-check"></i>保存</button>`;
}
async function saveMonthForm() {
  const body = { 園: S.garden, 年月: $('#m_ym').value, 公休数: $('#m_kyu').value, 状態: $('#m_state').value, 希望締切: $('#m_dl').value };
  if (!/^\d{4}-\d{2}$/.test(body.年月)) { toast('年月を入力してください'); return; }
  $('#monthSave').disabled = true;
  try {
    const was = (S.boot.months.find(x => x.年月 === body.年月) || {}).状態;
    await MonthAPI.save(body); S.sheet = null; toast('保存しました');
    if (was === '確定' && body.状態 !== '確定') await markPublished(body.年月);
    if (typeof SH !== 'undefined' && SH.data && SH.data.month && SH.data.month.年月 === body.年月) Object.assign(SH.data.month, { 公休数: body.公休数, 状態: body.状態, 希望締切: body.希望締切 });
    await loadBoot();
  }
  catch (e) { handleError(e); const b = $('#monthSave'); if (b) b.disabled = false; }
}

// ---------- 勤務パターン ----------
function openPatternSheet(id) {
  const p = id ? (S.boot.patterns || []).find(x => x.id === id) : null;
  S.sheet = { type: 'pattern', p: p ? Object.assign({}, p) : { 種別: '勤務', 並び順: String((S.boot.patterns || []).length + 1) } };
  render();
}
function patternSheetHTML() {
  const p = S.sheet.p;
  const types = ['勤務', '公休', '希望休', '有給', '半休', '特別休暇'];
  return `<div class="sheet-h"><h3>${p.id ? '勤務パターンの編集' : '勤務パターンの追加'}</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="grid2">
      <div class="field"><label>記号</label><input class="input" id="t_sym" value="${esc(p.記号)}" maxlength="10" placeholder="例：1、3(6h)、休"></div>
      <div class="field"><label>種別</label><select class="input" id="t_type">${types.map(t => `<option ${t === p.種別 ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>開始</label><input class="input" id="t_start" type="time" value="${esc(p.開始)}"></div>
      <div class="field"><label>終了</label><input class="input" id="t_end" type="time" value="${esc(p.終了)}"></div>
      <div class="field"><label>実働時間（h）</label><input class="input" id="t_work" type="number" step="0.5" inputmode="decimal" value="${esc(p.実働時間)}"></div>
      <div class="field"><label>並び順</label><input class="input" id="t_order" type="number" inputmode="numeric" value="${esc(p.並び順)}"></div>
    </div>
    <label style="display:flex;align-items:center;gap:8px;margin-bottom:14px"><input type="checkbox" id="t_late" ${p.遅番フラグ ? 'checked' : ''}> 遅番として数える</label>
    <button class="btn btn-green btn-block" id="patSave" onclick="savePatternForm()"><i class="ti ti-check"></i>保存</button>
    ${p.id ? `<button class="btn btn-danger btn-block" style="margin-top:10px" onclick="deletePatternForm()"><i class="ti ti-trash"></i>削除</button>` : ''}`;
}
async function savePatternForm() {
  const p = S.sheet.p;
  const body = { id: p.id || undefined, 園: S.garden, 記号: $('#t_sym').value.trim(), 種別: $('#t_type').value, 開始: $('#t_start').value, 終了: $('#t_end').value,
    実働時間: $('#t_work').value, 並び順: $('#t_order').value, 遅番フラグ: $('#t_late').checked };
  if (!body.記号) { toast('記号を入力してください'); return; }
  $('#patSave').disabled = true;
  try { await PatternAPI.save(body); S.sheet = null; toast('保存しました'); await loadBoot(); }
  catch (e) { handleError(e); const b = $('#patSave'); if (b) b.disabled = false; }
}
async function deletePatternForm() {
  if (!confirm(`「${S.sheet.p.記号}」を削除しますか？`)) return;
  try { await PatternAPI.delete(S.sheet.p.id); S.sheet = null; toast('削除しました'); await loadBoot(); }
  catch (e) { handleError(e); }
}
async function seedPatternsBtn(btn) {
  btn.disabled = true;
  try { const r = await PatternAPI.seed(S.garden); toast(`${r.count}件のパターンを入れました`); await loadBoot(); }
  catch (e) { handleError(e); btn.disabled = false; }
}

// ============================================================
//  シート（モーダル）
// ============================================================
function sheetHTML() {
  if (!S.sheet) return '';
  let inner = '';
  switch (S.sheet.type) {
    case 'day':     inner = daySheetHTML(); break;
    case 'staff':   inner = staffSheetHTML(); break;
    case 'pin':     inner = pinSheetHTML(); break;
    case 'pinlist': inner = pinListHTML(); break;
    case 'month':   inner = monthSheetHTML(); break;
    case 'pattern': inner = patternSheetHTML(); break;
    case 'gen':     inner = genSheetHTML(); break;
    case 'planwarn': inner = planWarnHTML(); break;
    case 'shshow':  inner = showSheetHTML(); break;
    case 'shprint': inner = printSheetHTML(); break;
    case 'daydetail': inner = dayDetailHTML(); break;
    case 'cond':    inner = condSheetHTML(); break;
    case 'staffcsv': inner = staffCSVHTML(); break;
    case 'reqmsg': inner = reqMsgSheetHTML(); break;
    case 'ropen':  inner = ropenSheetHTML(); break;
    case 'colorlabels': inner = colorLabelSheetHTML(); break;
    case 'paledit': inner = palEditHTML(); break;
    case 'groups': inner = groupSheetHTML(); break;
  }
  const wide = ['ropen', 'daydetail', 'cond', 'staff', 'gen', 'shshow', 'staffcsv', 'groups', 'paledit'].includes(S.sheet.type) ? ' sheet-wide' : '';
  return `<div class="overlay" onclick="if(event.target===this)closeSheet()"><div class="sheet${wide}">${inner}</div></div>`;
}
function closeSheet() { if (S.sheet && S.sheet.lock) return; S.sheet = null; render(); }   // lock：閉じられない（初回のパスワード変更）

// ---------- Chatwork用の依頼文（テンプレートは園のルールJSON「依頼文」に保存） ----------
const REQ_MSG_DEFAULT = '[info][title]{月}のシフト希望のお願い[/title]{月}のシフト希望を、{締切}までに提出してください。\n公休は{公休数}日です。\n{URL}[/info]\nまだ提出していない方：{未提出}';
function reqMsgTemplate() { return (S.boot.rules || {}).依頼文 || REQ_MSG_DEFAULT; }
function reqMsgText(tpl) {
  const d = S.ov.data || {}, m = d.month || {}, ym = S.ov.month || '';
  const cm = {}; (d.comments || []).forEach(c => cm[c.職員id] = c);
  const unsub = (d.staff || []).filter(s => !cm[s.id]).map(s => s.職員名);
  const dl = m.希望締切 ? `${fmtMD(m.希望締切)}（${WD[weekday(m.希望締切)]}）` : '締切日';
  const rep = { 園: S.garden, 月: ym ? `${Number(ym.slice(5))}月` : '', 年月: ym ? `${ym.slice(0, 4)}年${Number(ym.slice(5))}月` : '', 締切: dl, 公休数: m.公休数 || '－', URL: location.origin + location.pathname, 未提出: unsub.length ? unsub.join('、') : 'なし' };
  return String(tpl).replace(/\{(園|月|年月|締切|公休数|URL|未提出)\}/g, (_, k) => rep[k]);
}
function openRequestMsg() { S.sheet = { type: 'reqmsg', tpl: reqMsgTemplate() }; render(); }
function reqMsgSheetHTML() {
  const sh = S.sheet;
  return `<div class="sheet-h"><h3>Chatwork用の依頼文</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="field"><label>できあがり（このままコピーして貼り付けられます）</label><textarea class="input" id="rmOut" rows="7" readonly>${esc(reqMsgText(sh.tpl))}</textarea></div>
    <button class="btn btn-green btn-block" onclick="copyText(document.getElementById('rmOut').value,'依頼文をコピーしました')"><i class="ti ti-clipboard-copy"></i>コピーする</button>
    <div class="field" style="margin-top:14px"><label>テンプレート（園ごとに保存）</label><textarea class="input" id="rmTpl" rows="6" oninput="S.sheet.tpl=this.value;document.getElementById('rmOut').value=reqMsgText(this.value)">${esc(sh.tpl)}</textarea></div>
    <div class="note" style="margin-bottom:8px">置きかわる言葉：{園} {月} {年月} {締切} {公休数} {URL} {未提出}　（[info][title]…[/title]…[/info] は Chatwork の囲み表示）</div>
    <div class="btn-row"><button class="btn btn-ghost" onclick="S.sheet.tpl=REQ_MSG_DEFAULT;render()">最初の文に戻す</button>
      <button class="btn btn-primary" style="flex:1" onclick="saveReqMsgTpl()"><i class="ti ti-device-floppy"></i>テンプレートを保存</button></div>`;
}
async function saveReqMsgTpl() {
  const r = ShiftRules.mergeRules(S.boot.rules); r.依頼文 = S.sheet.tpl;
  try { await ShiftAPI.saveRules(S.garden, r); S.boot.rules = Object.assign({}, S.boot.rules || {}, { 依頼文: S.sheet.tpl }); if (typeof RP !== 'undefined' && RP.r) RP.r.依頼文 = S.sheet.tpl; toast('テンプレートを保存しました'); }
  catch (e) { handleError(e); }
}
async function copyText(t, msg) {
  try { await navigator.clipboard.writeText(t); toast(msg || 'コピーしました'); }
  catch (e) { const el = document.createElement('textarea'); el.value = t; document.body.appendChild(el); el.select(); document.execCommand('copy'); el.remove(); toast(msg || 'コピーしました'); }
}

// 未提出のまま閉じようとしたら警告
window.addEventListener('beforeunload', e => {
  if (S.req.dirty) { e.preventDefault(); e.returnValue = ''; }
});

start();
