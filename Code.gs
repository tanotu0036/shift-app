// ============================================================
//  保育園 シフト管理アプリ — GAS バックエンド（フェーズ1）
//  ・ログイン（園→名前→PIN）とセッション
//  ・職員マスタ／勤務パターン／月設定
//  ・シフト希望の提出と一覧
//
//  使い方（初回）:
//   1. 新しいスプレッドシートを作り、拡張機能 → Apps Script にこのファイルを貼る
//   2. （書き換え不要）スプレッドシートから開いたApps Scriptなら、そのシートを自動で使う
//      別のシートを使うときだけ、下の SHEET_ID にIDを入れる
//   3. エディタで setupSheets を実行（シートが作られる）
//   4. FIRST_ADMIN を書き換えて createFirstAdmin を実行（最初の管理者ができる）
//   5. デプロイ → 新しいデプロイ → ウェブアプリ（実行: 自分 / アクセス: 全員）
// ============================================================

// 空のままでよい（コードを貼り直してもIDを入れ直さなくて済むように）
const SHEET_ID = '';

const GARDENS = ['西新', '原', 'たの津', 'ちくし野'];

const SH = {
  STAFF   : '職員マスタ',
  PATTERN : '勤務パターン',
  MONTH   : '月設定',
  REQUEST : 'シフト希望',
  COMMENT : '希望コメント',
  SESSION : 'セッション',
  SHIFT   : 'シフト',
  RULE    : '園ルール',
  COND    : '職員条件',
};

const SCHEMAS = {
  [SH.STAFF]  : ['id','園','職員名','職種名','配置区分','担当クラス','雇用形態','権限','並び順','PINハッシュ','PINソルト','作成日時','更新日時','削除フラグ'],
  [SH.PATTERN]: ['id','園','記号','種別','開始','終了','実働時間','遅番フラグ','表示色','並び順','作成日時','更新日時','削除フラグ'],
  [SH.MONTH]  : ['id','園','年月','公休数','状態','希望締切','作成日時','更新日時','削除フラグ'],
  [SH.REQUEST]: ['id','園','年月','職員id','日付','種別','値','作成日時','更新日時','削除フラグ'],
  [SH.COMMENT]: ['id','園','年月','職員id','コメント','提出日時','作成日時','更新日時','削除フラグ'],
  [SH.SESSION]: ['token','職員id','有効期限','作成日時'],
  [SH.SHIFT]  : ['id','園','年月','職員id','日付','記号','調整','作成日時','更新日時','削除フラグ'],
  [SH.RULE]   : ['id','園','ルール','更新日時'],          // id = 園名
  [SH.COND]   : ['id','園','条件','更新日時'],            // id = 職員id
};

const ROLES        = ['職員', '作成者', '管理者'];
const PLACEMENTS   = ['保育士', 'みなし保育士', '子育て支援員', '加算職員', 'その他'];
const MONTH_STATES = ['準備中', '希望受付中', '作成中', '確定'];
const REQ_TYPES    = ['休み希望', '有給希望', '時間希望', '番希望', '午前半休希望', '午後半休希望', '夏季休暇希望'];

const SESSION_DAYS   = 30;   // ログイン有効期間
const MAX_FAIL       = 5;    // PIN連続失敗の上限
const LOCK_SECONDS   = 900;  // 上限を超えたらロックする秒数
const HASH_ROUNDS    = 300;

// ---------- 最初の管理者（createFirstAdmin で使う） ----------
const FIRST_ADMIN = { 園: 'たの津', 職員名: '管理者', PIN: '000000' };

// ============================================================
//  エントリーポイント（すべて POST text/plain で受ける）
// ============================================================
function doGet() {
  return json({ ok: false, error: 'POSTで呼び出してください' });
}

function doPost(e) {
  let p = {};
  try { p = JSON.parse(e.postData.contents); } catch (_) {}
  const action = p.action || '';
  try {
    let data;
    // ---- ログイン不要 ----
    if (action === 'getLoginList') data = getLoginList();
    else if (action === 'login')   data = login(p);
    else {
      // ---- ここから先はログイン必須 ----
      const me = auth(p.token);
      switch (action) {
        case 'logout'        : data = logout(p.token);           break;
        case 'changePin'     : data = changePin(me, p);           break;
        case 'getBootstrap'  : data = getBootstrap(me, p);        break;
        case 'getMyRequests' : data = getMyRequests(me, p);       break;
        case 'saveRequests'  : data = saveRequests(me, p);        break;
        case 'getOverview'   : data = getOverview(me, p);         break;
        case 'saveStaff'     : data = saveStaff(me, p);           break;
        case 'deleteStaff'   : data = deleteStaff(me, p);         break;
        case 'resetPin'      : data = resetPin(me, p);            break;
        case 'savePattern'   : data = savePattern(me, p);         break;
        case 'deletePattern' : data = deletePattern(me, p);       break;
        case 'seedPatterns'  : data = seedPatterns(me, p);        break;
        case 'saveMonth'     : data = saveMonth(me, p);           break;
        case 'getShiftData'  : data = getShiftData(me, p);        break;
        case 'saveShifts'    : data = saveShifts(me, p);          break;
        case 'saveRules'     : data = saveRules(me, p);           break;
        case 'saveStaffCond' : data = saveStaffCond(me, p);       break;
        default: throw new Error('unknown action: ' + action);
      }
    }
    return json({ ok: true, data });
  } catch (err) {
    return json({ ok: false, error: err.message, code: err.code || '' });
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================
//  シート操作の共通関数
//  ※ すべての列を書式「書式なしテキスト」にしているので、
//    日付・年月・id が自動で日付や数値に化けない
// ============================================================
let _ss = null;
function ss() {
  if (_ss) return _ss;
  const id = (SHEET_ID && !/ここに/.test(SHEET_ID)) ? SHEET_ID
    : PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  _ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!_ss) throw new Error('スプレッドシートが見つかりません。スプレッドシートの「拡張機能 → Apps Script」から開いたプロジェクトに貼るか、SHEET_ID を入れてください');
  return _ss;
}
function sh(name) {
  let s = ss().getSheetByName(name);
  if (!s) s = createSheet(name);  // 新しく増えたシートは自動で作る
  return s;
}
function createSheet(name) {
  const headers = SCHEMAS[name];
  if (!headers) throw new Error('シート「' + name + '」がありません');
  const s = ss().insertSheet(name);
  s.getRange(1, 1, s.getMaxRows(), Math.max(s.getMaxColumns(), headers.length)).setNumberFormat('@');
  s.getRange(1, 1, 1, headers.length).setValues([headers])
    .setBackground('#6A8F6A').setFontColor('#fff').setFontWeight('bold');
  s.setFrozenRows(1);
  return s;
}
function now() { return new Date().toISOString(); }
function newId() { return Utilities.getUuid().replace(/-/g, '').slice(0, 12); }

function readAll(name) {
  const values = sh(name).getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0];
  return values.slice(1)
    .filter(r => String(r[0]) !== '')
    .map(r => { const o = {}; headers.forEach((h, i) => o[h] = String(r[i])); return o; });
}
function readActive(name) { return readAll(name).filter(r => r.削除フラグ !== '1'); }

// 書き込み先の行数が足りなければ増やす（増やした行もテキスト書式にする）
function ensureRows(sheet, lastNeededRow, cols) {
  const max = sheet.getMaxRows();
  if (lastNeededRow <= max) return;
  const add = Math.max(lastNeededRow - max, 500);
  sheet.insertRowsAfter(max, add);
  sheet.getRange(max + 1, 1, add, cols).setNumberFormat('@');
}

function appendObjects(name, objs) {
  if (!objs.length) return;
  const sheet = sh(name);
  const headers = SCHEMAS[name];
  const rows = objs.map(o => headers.map(h => o[h] !== undefined && o[h] !== null ? String(o[h]) : ''));
  const start = sheet.getLastRow() + 1;
  ensureRows(sheet, start + rows.length - 1, headers.length);
  sheet.getRange(start, 1, rows.length, headers.length).setValues(rows);
}

function updateById(name, id, patch) {
  const sheet = sh(name);
  const values = sheet.getDataRange().getValues();
  const headers = values[0];
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(id)) {
      patch.更新日時 = now();
      const row = headers.map((h, j) => patch[h] !== undefined ? String(patch[h]) : values[i][j]);
      sheet.getRange(i + 1, 1, 1, headers.length).setValues([row]);
      return true;
    }
  }
  return false;
}

// 条件に合う行を物理削除して、新しい行に置き換える（希望の保存で使う）
function replaceRows(name, isTarget, newObjs) {
  const sheet = sh(name);
  const headers = SCHEMAS[name];
  const values = sheet.getDataRange().getValues();
  const keep = values.slice(1).filter(r => {
    if (String(r[0]) === '') return false;
    const o = {}; headers.forEach((h, i) => o[h] = String(r[i]));
    return !isTarget(o);
  }).map(r => r.map(String));
  const add = newObjs.map(o => headers.map(h => o[h] !== undefined ? String(o[h]) : ''));
  const all = keep.concat(add);
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, headers.length).clearContent();
  if (all.length) {
    ensureRows(sheet, all.length + 1, headers.length);
    sheet.getRange(2, 1, all.length, headers.length).setValues(all);
  }
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function fail(msg, code) { const e = new Error(msg); e.code = code || ''; throw e; }

// ============================================================
//  認証
// ============================================================
function hashPin(pin, salt) {
  let h = salt + ':' + pin;
  for (let i = 0; i < HASH_ROUNDS; i++) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h, Utilities.Charset.UTF_8);
    h = bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
  }
  return h;
}

function validPin(pin) { return /^\d{4,8}$/.test(String(pin || '')); }

function publicStaff(s) {
  return {
    id: s.id, 園: s.園, 職員名: s.職員名, 職種名: s.職種名, 配置区分: s.配置区分,
    担当クラス: s.担当クラス, 雇用形態: s.雇用形態, 権限: s.権限, 並び順: s.並び順,
    PIN設定済み: s.PINハッシュ ? '1' : '',
  };
}

// ログイン画面用：園ごとの名前だけ返す
function getLoginList() {
  const staff = readActive(SH.STAFF);
  const list = {};
  GARDENS.forEach(g => list[g] = []);
  staff.sort(byOrder).forEach(s => {
    if (list[s.園]) list[s.園].push({ id: s.id, 職員名: s.職員名 });
  });
  return { gardens: GARDENS, staff: list };
}

function login(p) {
  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + p.staffId;
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= MAX_FAIL) fail('PINを' + MAX_FAIL + '回まちがえたため、15分間ログインできません', 'LOCKED');

  const s = readActive(SH.STAFF).find(x => x.id === String(p.staffId));
  if (!s) fail('職員が見つかりません');
  if (!pinOk(s, p.pin)) {
    cache.put(failKey, String(fails + 1), LOCK_SECONDS);
    fail('PINがちがいます（あと' + (MAX_FAIL - fails - 1) + '回）');
  }
  cache.remove(failKey);

  const token = Utilities.getUuid() + Utilities.getUuid();
  const exp = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  withLock(() => appendObjects(SH.SESSION, [{ token, 職員id: s.id, 有効期限: exp, 作成日時: now() }]));
  cache.put('tok_' + token, s.id, 21600);
  return { token, me: publicStaff(s) };
}

function auth(token) {
  if (!token) fail('ログインしてください', 'AUTH');
  const cache = CacheService.getScriptCache();
  let staffId = cache.get('tok_' + token);
  if (!staffId) {
    const ses = readAll(SH.SESSION).find(r => r.token === String(token));
    if (!ses || new Date(ses.有効期限) < new Date()) fail('ログインの有効期限が切れました', 'AUTH');
    staffId = ses.職員id;
    cache.put('tok_' + token, staffId, 21600);
  }
  const me = readActive(SH.STAFF).find(s => s.id === staffId);
  if (!me) fail('職員が見つかりません', 'AUTH');
  return me;
}

function logout(token) {
  CacheService.getScriptCache().remove('tok_' + token);
  withLock(() => replaceRows(SH.SESSION, r => r.token === String(token) || new Date(r.有効期限) < new Date(), []));
  return true;
}

// PINがまだ設定されていない職員は、初期PIN（0000）で入れる。入ったあと本人が変更する
const INITIAL_PIN = '0000';
function pinOk(s, pin) {
  if (!s.PINハッシュ) return String(pin) === INITIAL_PIN;
  return hashPin(String(pin), s.PINソルト) === s.PINハッシュ;
}

function changePin(me, p) {
  if (!pinOk(me, p.oldPin)) fail('今のPINがちがいます');
  if (!validPin(p.newPin)) fail('PINは4〜8桁の数字にしてください');
  const salt = newId();
  withLock(() => updateById(SH.STAFF, me.id, { PINソルト: salt, PINハッシュ: hashPin(String(p.newPin), salt) }));
  return true;
}

// ---------- 権限 ----------
function isCreator(me) { return me.権限 === '作成者' || me.権限 === '管理者'; }
function requireCreator(me) { if (!isCreator(me)) fail('この操作は作成者のみできます'); }
function requireGarden(me, garden) {
  if (GARDENS.indexOf(garden) < 0) fail('園の指定がまちがっています');
  if (me.権限 === '管理者') return;
  if (me.園 !== garden) fail('他の園のデータは操作できません');
}

function byOrder(a, b) {
  return (Number(a.並び順) || 999) - (Number(b.並び順) || 999) || String(a.職員名 || a.記号).localeCompare(String(b.職員名 || b.記号), 'ja');
}

// ============================================================
//  起動時の一括取得
// ============================================================
function getBootstrap(me, p) {
  const garden = (isCreator(me) && p.garden) ? p.garden : me.園;
  requireGarden(me, garden);
  const months = readActive(SH.MONTH).filter(m => m.園 === garden)
    .sort((a, b) => a.年月 < b.年月 ? 1 : -1);
  let patterns = readActive(SH.PATTERN).filter(x => x.園 === garden).sort(byOrder);
  if (!patterns.length) {
    // 勤務パターンがまだない園には、勤務表サンプルのパターンを自動で入れる
    withLock(() => { if (!readActive(SH.PATTERN).some(y => y.園 === garden)) insertDefaultPatterns(garden); });
    patterns = readActive(SH.PATTERN).filter(x => x.園 === garden).sort(byOrder);
  }
  const res = {
    me: publicStaff(me),
    garden,
    gardens: me.権限 === '管理者' ? GARDENS : [me.園],
    months,
    patterns,
    constants: { ROLES, PLACEMENTS, MONTH_STATES, REQ_TYPES },
  };
  if (isCreator(me)) {
    const staff = readActive(SH.STAFF).filter(s => s.園 === garden).sort(byOrder);
    res.staff = staff.map(publicStaff);
    const ids = {}; staff.forEach(s => ids[s.id] = true);
    const rule = readAll(SH.RULE).find(r => r.id === garden);
    res.rules = rule ? parseJSON(rule.ルール, null) : null;
    res.conds = {};
    readAll(SH.COND).forEach(r => { if (ids[r.id]) res.conds[r.id] = parseJSON(r.条件, {}); });
  }
  return res;
}

// ============================================================
//  シフト希望
// ============================================================
function findMonth(garden, ym) {
  return readActive(SH.MONTH).find(m => m.園 === garden && m.年月 === ym);
}

function canStaffEdit(month) {
  if (!month || month.状態 !== '希望受付中') return false;
  if (month.希望締切) {
    const end = new Date(month.希望締切 + 'T23:59:59+09:00');
    if (new Date() > end) return false;
  }
  return true;
}

// 対象職員を決める（本人 or 作成者の代理入力）
function resolveTarget(me, staffId) {
  if (!staffId || staffId === me.id) return me;
  requireCreator(me);
  const t = readActive(SH.STAFF).find(s => s.id === String(staffId));
  if (!t) fail('職員が見つかりません');
  requireGarden(me, t.園);
  return t;
}

// シフト表に入れた行事（その月の分だけ）
function monthEvents(garden, ym) {
  const rule = readAll(SH.RULE).find(r => r.id === garden);
  const ev = ((rule ? parseJSON(rule.ルール, null) : null) || {}).行事 || {};
  const out = {};
  Object.keys(ev).forEach(k => { if (k.slice(0, 7) === ym && ev[k]) out[k] = ev[k]; });
  return out;
}

function getMyRequests(me, p) {
  const target = resolveTarget(me, p.staffId);
  const ym = String(p.month);
  const month = findMonth(target.園, ym);
  const requests = readActive(SH.REQUEST).filter(r => r.職員id === target.id && r.年月 === ym)
    .map(r => ({ 日付: r.日付, 種別: r.種別, 値: r.値 }));
  const c = readActive(SH.COMMENT).find(r => r.職員id === target.id && r.年月 === ym);
  // 確定した月は、本人の確定シフトも返す
  const shifts = (month && month.状態 === '確定')
    ? readActive(SH.SHIFT).filter(r => r.職員id === target.id && r.年月 === ym).map(r => ({ 日付: r.日付, 記号: r.記号, 調整: r.調整 }))
    : [];
  return {
    staff: publicStaff(target),
    month: month || null,
    editable: isCreator(me) ? !!month : canStaffEdit(month),
    requests,
    comment: c ? c.コメント : '',
    submittedAt: c ? c.提出日時 : '',
    holidays: getHolidays(ym),
    shifts,
    events: monthEvents(target.園, ym),
    wishTypes: gardenWishTypes(target.園),
  };
}
// 職員が出せる希望の種類（園のルール「希望の種類」。なければ null＝アプリの初期値）
function gardenWishTypes(garden) {
  const rule = readAll(SH.RULE).find(r => r.id === garden);
  const t = ((rule ? parseJSON(rule.ルール, null) : null) || {}).希望の種類;
  return Array.isArray(t) ? t : null;
}

// ============================================================
//  シフト表（作成者）
// ============================================================
function parseJSON(s, def) { try { return s ? JSON.parse(s) : def; } catch (_) { return def; } }

function getShiftData(me, p) {
  requireCreator(me);
  const garden = p.garden || me.園;
  requireGarden(me, garden);
  const ym = String(p.month);
  const staff = readActive(SH.STAFF).filter(s => s.園 === garden).sort(byOrder);
  const ids = {}; staff.forEach(s => ids[s.id] = true);
  const rule = readAll(SH.RULE).find(r => r.id === garden);
  const conds = {};
  readAll(SH.COND).forEach(r => { if (ids[r.id]) conds[r.id] = parseJSON(r.条件, {}); });
  return {
    month: findMonth(garden, ym) || null,
    staff: staff.map(publicStaff),
    patterns: readActive(SH.PATTERN).filter(x => x.園 === garden).sort(byOrder),
    shifts: readActive(SH.SHIFT).filter(r => r.園 === garden && r.年月 === ym)
      .map(r => ({ 職員id: r.職員id, 日付: r.日付, 記号: r.記号, 調整: r.調整 })),
    requests: readActive(SH.REQUEST).filter(r => r.園 === garden && r.年月 === ym)
      .map(r => ({ 職員id: r.職員id, 日付: r.日付, 種別: r.種別, 値: r.値 })),
    comments: readActive(SH.COMMENT).filter(r => r.園 === garden && r.年月 === ym)
      .map(r => ({ 職員id: r.職員id, コメント: r.コメント, 提出日時: r.提出日時 })),
    rules: rule ? parseJSON(rule.ルール, null) : null,
    conds,
    holidays: getHolidays(ym),
  };
}

function saveShifts(me, p) {
  requireCreator(me);
  const garden = p.garden || me.園;
  requireGarden(me, garden);
  const ym = String(p.month);
  if (!/^\d{4}-\d{2}$/.test(ym)) fail('年月の形式がまちがっています');
  if (!findMonth(garden, ym)) fail('この月はまだ登録されていません');
  const ids = {};
  readActive(SH.STAFF).filter(s => s.園 === garden).forEach(s => ids[s.id] = true);
  const ts = now();
  const rows = (Array.isArray(p.cells) ? p.cells : []).filter(c =>
    ids[c.職員id] && String(c.日付 || '').slice(0, 7) === ym && /^\d{4}-\d{2}-\d{2}$/.test(c.日付) && String(c.記号 || '') !== ''
  ).map(c => ({
    id: newId(), 園: garden, 年月: ym, 職員id: c.職員id, 日付: c.日付,
    記号: String(c.記号).slice(0, 20), 調整: String(c.調整 || '').slice(0, 6),
    作成日時: ts, 更新日時: ts, 削除フラグ: '',
  }));
  withLock(() => replaceRows(SH.SHIFT, r => r.園 === garden && r.年月 === ym, rows));
  return { savedAt: ts, count: rows.length };
}

function upsertJSON(name, id, garden, field, value) {
  const json = JSON.stringify(value || {});
  if (json.length > 40000) fail('設定が大きすぎます');
  withLock(() => {
    const cur = readAll(name).find(r => r.id === String(id));
    const obj = { 園: garden, 更新日時: now() }; obj[field] = json;
    if (cur) updateById(name, id, obj);
    else appendObjects(name, [Object.assign({ id: String(id) }, obj)]);
  });
}

function saveRules(me, p) {
  requireCreator(me);
  const garden = p.garden || me.園;
  requireGarden(me, garden);
  upsertJSON(SH.RULE, garden, garden, 'ルール', p.rules);
  return true;
}

function saveStaffCond(me, p) {
  requireCreator(me);
  const s = readActive(SH.STAFF).find(x => x.id === String(p.id));
  if (!s) fail('職員が見つかりません');
  requireGarden(me, s.園);
  upsertJSON(SH.COND, s.id, s.園, '条件', p.cond);
  return true;
}

function saveRequests(me, p) {
  const target = resolveTarget(me, p.staffId);
  const ym = String(p.month);
  if (!/^\d{4}-\d{2}$/.test(ym)) fail('年月の形式がまちがっています');
  const month = findMonth(target.園, ym);
  if (!month) fail('この月はまだ受付が始まっていません');
  if (!isCreator(me) && !canStaffEdit(month)) fail('この月の希望の受付は終了しています');

  const entries = Array.isArray(p.entries) ? p.entries : [];
  const seen = {};
  const rows = [];
  entries.forEach(e => {
    const d = String(e.日付 || '');
    if (d.slice(0, 7) !== ym || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    if (REQ_TYPES.indexOf(e.種別) < 0) return;
    if (seen[d]) return; // 1日1件
    seen[d] = true;
    rows.push({
      id: newId(), 園: target.園, 年月: ym, 職員id: target.id, 日付: d,
      種別: e.種別, 値: String(e.値 || '').slice(0, 100),
      作成日時: now(), 更新日時: now(), 削除フラグ: '',
    });
  });
  const comment = String(p.comment || '').slice(0, 1000);
  const ts = now();

  withLock(() => {
    replaceRows(SH.REQUEST, r => r.職員id === target.id && r.年月 === ym, rows);
    replaceRows(SH.COMMENT, r => r.職員id === target.id && r.年月 === ym, [{
      id: newId(), 園: target.園, 年月: ym, 職員id: target.id, コメント: comment,
      提出日時: ts, 作成日時: ts, 更新日時: ts, 削除フラグ: '',
    }]);
  });
  return { submittedAt: ts, count: rows.length };
}

function getOverview(me, p) {
  requireCreator(me);
  const garden = p.garden || me.園;
  requireGarden(me, garden);
  const ym = String(p.month);
  return {
    month: findMonth(garden, ym) || null,
    staff: readActive(SH.STAFF).filter(s => s.園 === garden).sort(byOrder).map(publicStaff),
    requests: readActive(SH.REQUEST).filter(r => r.園 === garden && r.年月 === ym)
      .map(r => ({ 職員id: r.職員id, 日付: r.日付, 種別: r.種別, 値: r.値 })),
    comments: readActive(SH.COMMENT).filter(r => r.園 === garden && r.年月 === ym)
      .map(r => ({ 職員id: r.職員id, コメント: r.コメント, 提出日時: r.提出日時 })),
    holidays: getHolidays(ym),
  };
}

// 祝日（Googleの日本の祝日カレンダー）。取得できなければ空配列
function getHolidays(ym) {
  const cache = CacheService.getScriptCache();
  const key = 'hol_' + ym;
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  let list = [];
  try {
    const cal = CalendarApp.getCalendarById('ja.japanese#holiday@group.v.calendar.google.com');
    const [y, m] = ym.split('-').map(Number);
    const evs = cal.getEvents(new Date(y, m - 1, 1), new Date(y, m, 1));
    list = evs.map(ev => ({
      日付: Utilities.formatDate(ev.getStartTime(), 'Asia/Tokyo', 'yyyy-MM-dd'),
      名称: ev.getTitle(),
    }));
  } catch (_) { list = []; }
  cache.put(key, JSON.stringify(list), 21600);
  return list;
}

// ============================================================
//  職員マスタ（作成者）
// ============================================================
function saveStaff(me, p) {
  requireCreator(me);
  const s = p.staff || {};
  const garden = s.園 || me.園;
  requireGarden(me, garden);
  if (!String(s.職員名 || '').trim()) fail('職員名を入力してください');
  const role = s.権限 || '職員';
  if (ROLES.indexOf(role) < 0) fail('権限がまちがっています');
  if (role === '管理者' && me.権限 !== '管理者') fail('管理者の権限は管理者だけが付けられます');
  if (s.配置区分 && PLACEMENTS.indexOf(s.配置区分) < 0) fail('配置区分がまちがっています');

  const obj = {
    園: garden, 職員名: String(s.職員名).trim(), 職種名: s.職種名 || '',
    配置区分: s.配置区分 || 'その他', 担当クラス: s.担当クラス || '',
    雇用形態: s.雇用形態 || '', 権限: role, 並び順: s.並び順 || '',
  };
  return withLock(() => {
    if (s.id) {
      const cur = readActive(SH.STAFF).find(x => x.id === String(s.id));
      if (!cur) fail('職員が見つかりません');
      requireGarden(me, cur.園);
      if (cur.権限 === '管理者' && me.権限 !== '管理者') fail('管理者の情報は管理者だけが変更できます');
      if (cur.id === me.id && role !== me.権限) fail('自分の権限は変更できません');
      updateById(SH.STAFF, cur.id, obj);
      return { id: cur.id };
    }
    const id = newId();
    let pinHash = '', salt = '';
    if (s.初期PIN) {
      if (!validPin(s.初期PIN)) fail('PINは4〜8桁の数字にしてください');
      salt = newId(); pinHash = hashPin(String(s.初期PIN), salt);
    }
    appendObjects(SH.STAFF, [Object.assign({ id, PINハッシュ: pinHash, PINソルト: salt, 作成日時: now(), 更新日時: now(), 削除フラグ: '' }, obj)]);
    return { id };
  });
}

function deleteStaff(me, p) {
  requireCreator(me);
  const cur = readActive(SH.STAFF).find(x => x.id === String(p.id));
  if (!cur) fail('職員が見つかりません');
  requireGarden(me, cur.園);
  if (cur.id === me.id) fail('自分は削除できません');
  if (cur.権限 === '管理者' && me.権限 !== '管理者') fail('管理者は削除できません');
  withLock(() => updateById(SH.STAFF, cur.id, { 削除フラグ: '1' }));
  return true;
}

function resetPin(me, p) {
  requireCreator(me);
  const cur = readActive(SH.STAFF).find(x => x.id === String(p.id));
  if (!cur) fail('職員が見つかりません');
  requireGarden(me, cur.園);
  if (cur.権限 === '管理者' && me.権限 !== '管理者') fail('管理者のPINは管理者だけがリセットできます');
  if (!validPin(p.pin)) fail('PINは4〜8桁の数字にしてください');
  const salt = newId();
  withLock(() => {
    updateById(SH.STAFF, cur.id, { PINソルト: salt, PINハッシュ: hashPin(String(p.pin), salt) });
    // その職員のログインをすべて切る
    replaceRows(SH.SESSION, r => r.職員id === cur.id, []);
  });
  return true;
}

// ============================================================
//  勤務パターン（作成者）
// ============================================================
const PATTERN_TYPES = ['勤務', '公休', '希望休', '有給', '半休', '特別休暇'];

function savePattern(me, p) {
  requireCreator(me);
  const x = p.pattern || {};
  const garden = x.園 || me.園;
  requireGarden(me, garden);
  if (!String(x.記号 || '').trim()) fail('記号を入力してください');
  if (PATTERN_TYPES.indexOf(x.種別 || '勤務') < 0) fail('種別がまちがっています');
  const obj = {
    園: garden, 記号: String(x.記号).trim(), 種別: x.種別 || '勤務',
    開始: x.開始 || '', 終了: x.終了 || '', 実働時間: x.実働時間 || '',
    遅番フラグ: x.遅番フラグ ? '1' : '', 表示色: x.表示色 || '', 並び順: x.並び順 || '',
  };
  return withLock(() => {
    const dup = readActive(SH.PATTERN).find(y => y.園 === garden && y.記号 === obj.記号 && y.id !== String(x.id || ''));
    if (dup) fail('記号「' + obj.記号 + '」はすでにあります');
    if (x.id) {
      const cur = readActive(SH.PATTERN).find(y => y.id === String(x.id));
      if (!cur) fail('勤務パターンが見つかりません');
      requireGarden(me, cur.園);
      updateById(SH.PATTERN, cur.id, obj);
      return { id: cur.id };
    }
    const id = newId();
    appendObjects(SH.PATTERN, [Object.assign({ id, 作成日時: now(), 更新日時: now(), 削除フラグ: '' }, obj)]);
    return { id };
  });
}

function deletePattern(me, p) {
  requireCreator(me);
  const cur = readActive(SH.PATTERN).find(y => y.id === String(p.id));
  if (!cur) fail('勤務パターンが見つかりません');
  requireGarden(me, cur.園);
  withLock(() => updateById(SH.PATTERN, cur.id, { 削除フラグ: '1' }));
  return true;
}

// たの津の勤務表をもとにした初期パターンを入れる（その園にまだ1件もないときだけ）
function seedPatterns(me, p) {
  requireCreator(me);
  const garden = p.garden || me.園;
  requireGarden(me, garden);
  return withLock(() => {
    if (readActive(SH.PATTERN).some(y => y.園 === garden)) fail('この園にはすでに勤務パターンがあります');
    return { count: insertDefaultPatterns(garden) };
  });
}

// 勤務表サンプル（たの津 4月）の凡例。rules.js の DEFAULT_PATTERNS と同じ内容
const DEFAULT_PATTERNS = [
  ['1', '勤務', '07:00', '16:00', '8', ''],
  ['2', '勤務', '07:30', '16:30', '8', ''],
  ['3', '勤務', '08:00', '17:00', '8', ''],
  ['3(6h)', '勤務', '08:00', '14:00', '6', ''],
  ['4', '勤務', '08:30', '17:30', '8', ''],
  ['5', '勤務', '09:00', '18:00', '8', ''],
  ['6', '勤務', '09:30', '18:30', '8', ''],
  ['6(6h)', '勤務', '09:30', '15:30', '6', ''],
  ['7', '勤務', '10:00', '19:00', '8', '1'],
  ['7(7h)', '勤務', '10:00', '18:00', '7', ''],
  ['8', '勤務', '10:30', '19:30', '8', '1'],
  ['9', '勤務', '11:00', '20:00', '8', '1'],
  ['10', '勤務', '11:30', '20:30', '8', '1'],
  ['休', '公休', '', '', '', ''],
  ['×', '希望休', '', '', '', ''],
  ['有', '有給', '', '', '', ''],
  ['半', '半休', '', '', '', ''],
  ['夏季', '特別休暇', '', '', '', ''],
];

function insertDefaultPatterns(garden) {
  appendObjects(SH.PATTERN, DEFAULT_PATTERNS.map((b, i) => ({
    id: newId(), 園: garden, 記号: b[0], 種別: b[1], 開始: b[2], 終了: b[3], 実働時間: b[4],
    遅番フラグ: b[5], 表示色: '', 並び順: String(i + 1), 作成日時: now(), 更新日時: now(), 削除フラグ: '',
  })));
  return DEFAULT_PATTERNS.length;
}

// ============================================================
//  月設定（作成者）
// ============================================================
function saveMonth(me, p) {
  requireCreator(me);
  const m = p.monthSetting || {};
  const garden = m.園 || me.園;
  requireGarden(me, garden);
  if (!/^\d{4}-\d{2}$/.test(String(m.年月 || ''))) fail('年月の形式がまちがっています');
  if (MONTH_STATES.indexOf(m.状態 || '準備中') < 0) fail('状態がまちがっています');
  if (m.希望締切 && !/^\d{4}-\d{2}-\d{2}$/.test(m.希望締切)) fail('締切日の形式がまちがっています');
  const obj = { 園: garden, 年月: m.年月, 公休数: m.公休数 || '', 状態: m.状態 || '準備中', 希望締切: m.希望締切 || '' };
  return withLock(() => {
    const cur = readActive(SH.MONTH).find(x => x.園 === garden && x.年月 === m.年月);
    if (cur) { updateById(SH.MONTH, cur.id, obj); return { id: cur.id }; }
    const id = newId();
    appendObjects(SH.MONTH, [Object.assign({ id, 作成日時: now(), 更新日時: now(), 削除フラグ: '' }, obj)]);
    return { id };
  });
}

// ============================================================
//  エディタから実行する関数
// ============================================================
function setupSheets() {
  const spreadsheet = ss();
  Object.keys(SCHEMAS).forEach(name => {
    const headers = SCHEMAS[name];
    let sheet = spreadsheet.getSheetByName(name);
    if (!sheet) sheet = spreadsheet.insertSheet(name);
    // 全列を書式なしテキストに（日付・ID の自動変換を防ぐ）
    sheet.getRange(1, 1, sheet.getMaxRows(), Math.max(sheet.getMaxColumns(), headers.length)).setNumberFormat('@');
    if (sheet.getRange(1, 1).getValue() === '') {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers])
        .setBackground('#6A8F6A').setFontColor('#fff').setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  });
  return 'セットアップ完了';
}

function createFirstAdmin() {
  const staff = readActive(SH.STAFF);
  if (staff.some(s => s.権限 === '管理者')) throw new Error('管理者はすでにいます');
  if (!validPin(FIRST_ADMIN.PIN)) throw new Error('PINは4〜8桁の数字にしてください');
  const salt = newId();
  appendObjects(SH.STAFF, [{
    id: newId(), 園: FIRST_ADMIN.園, 職員名: FIRST_ADMIN.職員名, 職種名: '', 配置区分: 'その他',
    担当クラス: '', 雇用形態: '', 権限: '管理者', 並び順: '0',
    PINハッシュ: hashPin(FIRST_ADMIN.PIN, salt), PINソルト: salt,
    作成日時: now(), 更新日時: now(), 削除フラグ: '',
  }]);
  return '管理者を作成しました。ログイン後すぐにPINを変更してください';
}

// 期限切れセッションの掃除（トリガーで1日1回実行すると良い）
function cleanSessions() {
  withLock(() => replaceRows(SH.SESSION, r => new Date(r.有効期限) < new Date(), []));
}
