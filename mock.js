// ============================================================
//  テスト用のブラウザ内バックエンド（?mock=1 のときだけ使う）
//  Code.gs と同じ動きをlocalStorage上でまねる。本番では使われない。
//  テストアカウント: たの津「テスト管理者」PIN 1111 / 「職員A」PIN 2222
// ============================================================
(function () {
  const KEY = 'shift_mock_db';
  const GARDENS = ['西新', '原', 'たの津', 'ちくし野'];
  const ROLES = ['職員', '作成者', '管理者'];
  const PLACEMENTS = ['保育士', 'みなし保育士', '子育て支援員', '加算職員', 'その他'];
  const MONTH_STATES = ['準備中', '希望受付中', '作成中', '確定'];
  const REQ_TYPES = ['休み希望', '有給希望', '時間希望', '番希望'];

  const id = () => Math.random().toString(36).slice(2, 14);
  const now = () => new Date().toISOString();

  function nextMonth(offset) {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + offset);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  function seed() {
    const staff = [];
    const add = (name, job, place, cls, role, pin) => staff.push({ id: id(), 園: 'たの津', 職員名: name, 職種名: job, 配置区分: place, 担当クラス: cls, 雇用形態: '常勤', 権限: role, 並び順: String(staff.length + 1), pin });
    add('テスト管理者', '園長', 'その他', '', '管理者', '1111');
    add('職員A', '保育士', '保育士', '4・5歳', '職員', '2222');
    add('職員B', '保育士', '保育士', '4・5歳', '職員', '3333');
    add('職員C', '看護師（保育士カウント）', 'みなし保育士', '0歳', '職員', '4444');
    add('職員D', '子育て支援員', '子育て支援員', '1歳', '職員', '');
    add('職員E', '調理師', 'その他', '調理', '職員', '5555');
    const pats = [['1','勤務','07:00','16:00','8',''],['3','勤務','08:00','17:00','8',''],['5','勤務','09:00','18:00','8',''],['7','勤務','10:00','19:00','8','1'],['8','勤務','10:30','19:30','8','1'],['休','公休','','','',''],['×','希望休','','','',''],['有','有給','','','','']]
      .map((b, i) => ({ id: id(), 園: 'たの津', 記号: b[0], 種別: b[1], 開始: b[2], 終了: b[3], 実働時間: b[4], 遅番フラグ: b[5], 表示色: '', 並び順: String(i + 1) }));
    const m1 = nextMonth(1), m2 = nextMonth(2);
    const deadline = m1 + '-01';
    return {
      staff, patterns: pats,
      months: [
        { id: id(), 園: 'たの津', 年月: m2, 公休数: '9', 状態: '希望受付中', 希望締切: '' },
        { id: id(), 園: 'たの津', 年月: m1, 公休数: '10', 状態: '作成中', 希望締切: deadline },
      ],
      requests: [
        { 職員id: staff[2].id, 年月: m2, 日付: m2 + '-03', 種別: '休み希望', 値: '' },
        { 職員id: staff[2].id, 年月: m2, 日付: m2 + '-10', 種別: '有給希望', 値: '' },
        { 職員id: staff[2].id, 年月: m2, 日付: m2 + '-14', 種別: '時間希望', 値: '16:00まで' },
      ],
      comments: [{ 職員id: staff[2].id, 年月: m2, コメント: '6連勤は避けていただけると助かります。', 提出日時: now() }],
      sessions: {},
    };
  }

  function load() {
    try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.staff) return d; } catch (_) {}
    const d = seed(); save(d); return d;
  }
  function save(d) { localStorage.setItem(KEY, JSON.stringify(d)); }

  function pub(s) {
    const { pin, ...rest } = s;
    return Object.assign(rest, { PIN設定済み: pin ? '1' : '' });
  }
  function fail(msg, code) { const e = new Error(msg); e.code = code || ''; throw e; }
  const isCreator = me => me.権限 === '作成者' || me.権限 === '管理者';
  const reqCreator = me => { if (!isCreator(me)) fail('この操作は作成者のみできます'); };
  const reqGarden = (me, g) => { if (GARDENS.indexOf(g) < 0) fail('園の指定がまちがっています'); if (me.権限 !== '管理者' && me.園 !== g) fail('他の園のデータは操作できません'); };
  const byOrder = (a, b) => (Number(a.並び順) || 999) - (Number(b.並び順) || 999);

  function holidays(ym) {
    // テスト用：毎月の第2月曜を祝日扱い
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1, 1);
    let mondays = 0;
    while (d.getMonth() === m - 1) {
      if (d.getDay() === 1 && ++mondays === 2) return [{ 日付: ym + '-' + String(d.getDate()).padStart(2, '0'), 名称: 'テスト祝日' }];
      d.setDate(d.getDate() + 1);
    }
    return [];
  }

  function canStaffEdit(month) {
    if (!month || month.状態 !== '希望受付中') return false;
    if (month.希望締切 && new Date() > new Date(month.希望締切 + 'T23:59:59+09:00')) return false;
    return true;
  }

  function target(db, me, staffId) {
    if (!staffId || staffId === me.id) return me;
    reqCreator(me);
    const t = db.staff.find(s => s.id === staffId);
    if (!t) fail('職員が見つかりません');
    reqGarden(me, t.園);
    return t;
  }

  const handlers = {
    getLoginList(db) {
      const staff = {}; GARDENS.forEach(g => staff[g] = []);
      db.staff.slice().sort(byOrder).forEach(s => staff[s.園] && staff[s.園].push({ id: s.id, 職員名: s.職員名 }));
      return { gardens: GARDENS, staff };
    },
    login(db, p) {
      const s = db.staff.find(x => x.id === p.staffId);
      if (!s || !s.pin) fail('この職員はまだPINが設定されていません。作成者に連絡してください');
      if (String(p.pin) !== s.pin) fail('PINがちがいます');
      const token = id() + id();
      db.sessions[token] = s.id;
      return { token, me: pub(s) };
    },
    logout(db, p, me) { delete db.sessions[p.token]; return true; },
    changePin(db, p, me) {
      if (String(p.oldPin) !== me.pin) fail('今のPINがちがいます');
      if (!/^\d{4,8}$/.test(String(p.newPin))) fail('PINは4〜8桁の数字にしてください');
      me.pin = String(p.newPin); return true;
    },
    getBootstrap(db, p, me) {
      const garden = (isCreator(me) && p.garden) ? p.garden : me.園;
      reqGarden(me, garden);
      const res = {
        me: pub(me), garden, gardens: me.権限 === '管理者' ? GARDENS : [me.園],
        months: db.months.filter(m => m.園 === garden).sort((a, b) => a.年月 < b.年月 ? 1 : -1),
        patterns: db.patterns.filter(x => x.園 === garden).sort(byOrder),
        constants: { ROLES, PLACEMENTS, MONTH_STATES, REQ_TYPES },
      };
      if (isCreator(me)) res.staff = db.staff.filter(s => s.園 === garden).sort(byOrder).map(pub);
      return res;
    },
    getMyRequests(db, p, me) {
      const t = target(db, me, p.staffId);
      const month = db.months.find(m => m.園 === t.園 && m.年月 === p.month) || null;
      const c = db.comments.find(r => r.職員id === t.id && r.年月 === p.month);
      return {
        staff: pub(t), month, editable: isCreator(me) ? !!month : canStaffEdit(month),
        requests: db.requests.filter(r => r.職員id === t.id && r.年月 === p.month).map(({ 日付, 種別, 値 }) => ({ 日付, 種別, 値 })),
        comment: c ? c.コメント : '', submittedAt: c ? c.提出日時 : '', holidays: holidays(p.month),
      };
    },
    saveRequests(db, p, me) {
      const t = target(db, me, p.staffId);
      const month = db.months.find(m => m.園 === t.園 && m.年月 === p.month);
      if (!month) fail('この月はまだ受付が始まっていません');
      if (!isCreator(me) && !canStaffEdit(month)) fail('この月の希望の受付は終了しています');
      const seen = {};
      const rows = (p.entries || []).filter(e => e.日付.slice(0, 7) === p.month && REQ_TYPES.includes(e.種別) && !seen[e.日付] && (seen[e.日付] = true))
        .map(e => ({ 職員id: t.id, 園: t.園, 年月: p.month, 日付: e.日付, 種別: e.種別, 値: String(e.値 || '') }));
      db.requests = db.requests.filter(r => !(r.職員id === t.id && r.年月 === p.month)).concat(rows);
      db.comments = db.comments.filter(r => !(r.職員id === t.id && r.年月 === p.month));
      const ts = now();
      db.comments.push({ 職員id: t.id, 年月: p.month, コメント: String(p.comment || ''), 提出日時: ts });
      return { submittedAt: ts, count: rows.length };
    },
    getOverview(db, p, me) {
      reqCreator(me);
      const garden = p.garden || me.園; reqGarden(me, garden);
      const staff = db.staff.filter(s => s.園 === garden).sort(byOrder);
      const ids = staff.map(s => s.id);
      return {
        month: db.months.find(m => m.園 === garden && m.年月 === p.month) || null,
        staff: staff.map(pub),
        requests: db.requests.filter(r => ids.includes(r.職員id) && r.年月 === p.month),
        comments: db.comments.filter(r => ids.includes(r.職員id) && r.年月 === p.month),
        holidays: holidays(p.month),
      };
    },
    saveStaff(db, p, me) {
      reqCreator(me);
      const s = p.staff || {}; const garden = s.園 || me.園; reqGarden(me, garden);
      if (!String(s.職員名 || '').trim()) fail('職員名を入力してください');
      const role = s.権限 || '職員';
      if (role === '管理者' && me.権限 !== '管理者') fail('管理者の権限は管理者だけが付けられます');
      const obj = { 園: garden, 職員名: s.職員名.trim(), 職種名: s.職種名 || '', 配置区分: s.配置区分 || 'その他', 担当クラス: s.担当クラス || '', 雇用形態: s.雇用形態 || '', 権限: role, 並び順: s.並び順 || '' };
      if (s.id) {
        const cur = db.staff.find(x => x.id === s.id); if (!cur) fail('職員が見つかりません');
        if (cur.id === me.id && role !== me.権限) fail('自分の権限は変更できません');
        Object.assign(cur, obj); return { id: cur.id };
      }
      if (s.初期PIN && !/^\d{4,8}$/.test(s.初期PIN)) fail('PINは4〜8桁の数字にしてください');
      const nid = id(); db.staff.push(Object.assign({ id: nid, pin: s.初期PIN || '' }, obj)); return { id: nid };
    },
    deleteStaff(db, p, me) {
      reqCreator(me);
      if (p.id === me.id) fail('自分は削除できません');
      db.staff = db.staff.filter(s => s.id !== p.id); return true;
    },
    resetPin(db, p, me) {
      reqCreator(me);
      if (!/^\d{4,8}$/.test(String(p.pin))) fail('PINは4〜8桁の数字にしてください');
      const s = db.staff.find(x => x.id === p.id); if (!s) fail('職員が見つかりません');
      s.pin = String(p.pin); return true;
    },
    savePattern(db, p, me) {
      reqCreator(me);
      const x = p.pattern || {}; const garden = x.園 || me.園;
      if (!String(x.記号 || '').trim()) fail('記号を入力してください');
      if (db.patterns.some(y => y.園 === garden && y.記号 === x.記号.trim() && y.id !== x.id)) fail('記号「' + x.記号 + '」はすでにあります');
      const obj = { 園: garden, 記号: x.記号.trim(), 種別: x.種別 || '勤務', 開始: x.開始 || '', 終了: x.終了 || '', 実働時間: x.実働時間 || '', 遅番フラグ: x.遅番フラグ ? '1' : '', 表示色: '', 並び順: x.並び順 || '' };
      if (x.id) { Object.assign(db.patterns.find(y => y.id === x.id), obj); return { id: x.id }; }
      const nid = id(); db.patterns.push(Object.assign({ id: nid }, obj)); return { id: nid };
    },
    deletePattern(db, p, me) { reqCreator(me); db.patterns = db.patterns.filter(y => y.id !== p.id); return true; },
    seedPatterns(db, p, me) {
      reqCreator(me); const garden = p.garden || me.園;
      if (db.patterns.some(y => y.園 === garden)) fail('この園にはすでに勤務パターンがあります');
      ['1', '3', '5', '7', '休', '×', '有'].forEach((k, i) => db.patterns.push({ id: id(), 園: garden, 記号: k, 種別: i < 4 ? '勤務' : ['公休', '希望休', '有給'][i - 4], 開始: '', 終了: '', 実働時間: '', 遅番フラグ: '', 表示色: '', 並び順: String(i + 1) }));
      return { count: 7 };
    },
    saveMonth(db, p, me) {
      reqCreator(me);
      const m = p.monthSetting || {}; const garden = m.園 || me.園; reqGarden(me, garden);
      if (!/^\d{4}-\d{2}$/.test(String(m.年月 || ''))) fail('年月の形式がまちがっています');
      const obj = { 園: garden, 年月: m.年月, 公休数: m.公休数 || '', 状態: m.状態 || '準備中', 希望締切: m.希望締切 || '' };
      const cur = db.months.find(x => x.園 === garden && x.年月 === m.年月);
      if (cur) { Object.assign(cur, obj); return { id: cur.id }; }
      const nid = id(); db.months.push(Object.assign({ id: nid }, obj)); return { id: nid };
    },
  };

  window.MockBackend = {
    async handle(p) {
      await new Promise(r => setTimeout(r, 150)); // 通信っぽい待ち
      const db = load();
      try {
        const fn = handlers[p.action];
        if (!fn) fail('unknown action: ' + p.action);
        let me = null;
        if (p.action !== 'getLoginList' && p.action !== 'login') {
          const sid = db.sessions[p.token];
          me = sid && db.staff.find(s => s.id === sid);
          if (!me) fail('ログインしてください', 'AUTH');
        }
        const data = fn(db, p, me);
        save(db);
        return { ok: true, data: JSON.parse(JSON.stringify(data)) };
      } catch (e) {
        return { ok: false, error: e.message, code: e.code || '' };
      }
    },
    reset() { localStorage.removeItem(KEY); },
  };
})();
