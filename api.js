// ============================================================
//  GAS API クライアント
//  すべて POST（text/plain でCORSプリフライト回避）
//  ・ログイントークンはURLに載せず、本文に入れる
//  ・URL に ?mock=1 を付けると、ブラウザ内のテストデータ（mock.js）で動く
// ============================================================

const API_URL = 'https://script.google.com/macros/s/AKfycbwC2AgL085bkkSXi-Z41lguBIL8BcTkfzR78-S0KlzFkvtRzazMbxZnnMnhqaq6jZm11Q/exec';

const USE_MOCK = /[?&]mock=1/.test(location.search) || !/^https:\/\//.test(API_URL);

async function apiPost(action, body = {}) {
  const token = localStorage.getItem('shift_token') || '';
  const payload = { action, token, ...body };
  let data;
  if (USE_MOCK) {
    data = await window.MockBackend.handle(payload);
  } else {
    const res = await fetch(API_URL, {
      method : 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body   : JSON.stringify(payload),
    }).catch(() => { throw new Error('通信できませんでした。もう一度お試しください'); });
    data = await res.json();
  }
  if (!data.ok) {
    const err = new Error(String(data.error || 'APIエラー').replace(/PIN/g, 'パスワード'));   // サーバーの文言の「PIN」も「パスワード」と出す
    err.code = data.code || '';
    throw err;
  }
  return data.data;
}

// 園のパスワードを通った端末のしるし（門札）。名前の一覧とログインのときに付けて送る
const gateMem = {};   // localStorage が使えない端末用
function getGate(garden) { try { return localStorage.getItem('shift_gate:' + garden) || ''; } catch (_) { return gateMem[garden] || ''; } }
function setGate(garden, v) {
  gateMem[garden] = v;
  try { if (v) localStorage.setItem('shift_gate:' + garden, v); else localStorage.removeItem('shift_gate:' + garden); } catch (_) {}
}

const AuthAPI = {
  openGate  : (garden, pass)        => apiPost('openGate', { gateGarden: garden, pass }),
  loginList : (garden)              => apiPost('getLoginList', { gateGarden: garden, gate: getGate(garden) }),
  login     : (garden, staffId, pin) => apiPost('login', { gateGarden: garden, gate: getGate(garden), staffId, pin }),
  logout    : ()                    => apiPost('logout'),
  changePin : (oldPin, newPin)      => apiPost('changePin', { oldPin, newPin }),
};
const BootAPI = {
  get       : (garden)              => apiPost('getBootstrap', { garden }),
};
const RequestAPI = {
  get       : (month, staffId)      => apiPost('getMyRequests', { month, staffId }),
  save      : (month, entries, comment, staffId) => apiPost('saveRequests', { month, entries, comment, staffId }),
  overview  : (garden, month)       => apiPost('getOverview', { garden, month }),
};
const StaffAPI = {
  save      : (staff)               => apiPost('saveStaff', { staff }),
  delete    : (id)                  => apiPost('deleteStaff', { id }),
  issuePins : (ids)                 => apiPost('resetPin', { ids }),
};
const PatternAPI = {
  save      : (pattern)             => apiPost('savePattern', { pattern }),
  delete    : (id)                  => apiPost('deletePattern', { id }),
  seed      : (garden)              => apiPost('seedPatterns', { garden }),
};
const ShiftAPI = {
  get       : (garden, month)       => apiPost('getShiftData', { garden, month }),
  save      : (garden, month, cells, kind) => apiPost('saveShifts', { garden, month, cells, kind }),
  saveRules : (garden, rules)       => apiPost('saveRules', { garden, rules }),
  saveCond  : (id, cond)            => apiPost('saveStaffCond', { id, cond }),
};
const MonthAPI = {
  save      : (monthSetting)        => apiPost('saveMonth', { monthSetting }),
};
