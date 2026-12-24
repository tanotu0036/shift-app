// ============================================================
//  シフトの判定と自動作成（画面に依存しない計算だけのファイル）
//
//  evaluate(ctx)  … 条件チェック・集計（職員ごと／日ごと／30分ごと）
//  generate(ctx)  … 希望・ルール・個人条件をもとにシフトを自動作成
//
//  ctx = {
//    ym, staff[], patterns[], shifts{職員id:{日付:{記号,調整}}},
//    requests{職員id:{日付:{種別,値}}}, conds{職員id:{...}},
//    rules{...}, holidays{日付:名称}, month{公休数,...}
//  }
// ============================================================
const ShiftRules = (() => {

  // ---------- 園のルール（初期値はたの津の勤務表をもとにしている） ----------
  const DEFAULT_RULES = {
    開所: '07:00',
    閉所: '20:00',
    土曜閉所: '19:00',
    休園曜日: [0],                // 0=日曜
    割る数: { '0歳': 3, '1・2歳': 6, '3歳': 15, '4歳以上': 25 },
    最低人数: 2,
    保育士割合: 50,             // 運営費の申請区分（保育士比率 50%・75%・100%）。月の常勤換算で判定する（月次報告と同じ見方）
    時間帯の保育士割合: 50,     // 30分ごとの判定で、保育従事者のうち保育士が何%以上いるか（助成の最低条件：半数以上。定員20人以上の保育事業者型は75%）
    早番: { 番: '1', 人数: 2 },
    遅番: { 平日: '8', 土曜: '7', 人数: 2 },
    休憩: { 対象時間: 6, 長さ: 60, 除外: 60 },
    休憩を判定する: false,      // 休憩で抜ける時間も配置基準を満たすかを、判定・自動作成に入れるか（初期値は入れない）
    連勤上限: 5,
    数えないクラス: ['給食室', '事務室', '園長'],   // このクラスの職員は、配置基準・番の人数・出勤人数・休みの人数に数えない（「園長」は職種が園長の職員）
    自動作成しないクラス: ['給食室', '園長'],      // このクラスの職員のシフトは自動作成しない（入っているセルはそのまま）
    使わない番: [],            // 自動作成で入れない番（個人条件の「入れる番」で選んだ人は別）
    遅番の翌日早番NG: true,     // 遅番の次の日に早番を入れない
    ほかの遅番なし: true,
    同じクラスで同じ番を避ける: true,
    合同クラス: [],             // 合同で過ごすクラスの組み合わせ（例：[['1歳児','2歳児']]）。同じクラスとして扱う   // 同じ担当クラスの人どうしが、同じ日に同じ番にならないように（できるだけ）       // その日の遅番（平日8番など）のほかに、遅番の印がある番（7番など）を自動で入れない
    番の組み方: [],
    組み方を優先: false,
    組み方に入れる加算: ['保育補助者雇上強化加算', '病児保育加算（体調不良児対応型）'],   // 組み方を優先のとき、配置に数えないこの加算の人も、番の組み方の人数に入れる       // true：番の組み方で入れた番は、配置基準が足りなくても入れ替えない（あとで手で直す）            // 早番・遅番以外の番を、優先順に何人ずつ入れるか [{番, 人数, 優先, 曜日:'毎日'|'平日'|'土曜'}]
    休みの前後: { 平日: { 前日早く: false, 翌日遅く: false }, 土曜: { 前日早く: false, 翌日遅く: false } },   // 休みの前日は早い番、休みの次の日は遅い番（平日・土曜別）
    // 児童育成協会（企業主導型保育事業）の加算のうち、職員ごとに印をつけるもの。園で使う加算に合わせて、ルール画面で足したり消したりできる
    //  加算に入る職員は、配置基準の人数に数えない
    加算一覧: ['病児保育加算（体調不良児対応型）', '保育補助者雇上強化加算', '連携推進加算', '保育体制強化加算'],
    細かいルール: [],         // 定型ルール（番の人数・時間帯の人数・同時に休まない・番の回数・同じ番の連続・番の優先・曜日の番・休みにしない日）
    ルールメモ: '',            // 自由記述のルール（シフト表の上に表示して確認に使う）
    児童: [
      { クラス: '0歳', 区分: '0歳', 人数: 4 },
      { クラス: '1歳', 区分: '1・2歳', 人数: 8 },
      { クラス: '2歳', 区分: '1・2歳', 人数: 7 },
      { クラス: '3歳', 区分: '3歳', 人数: 6 },
      { クラス: '4歳', 区分: '4歳以上', 人数: 3 },
      { クラス: '5歳', 区分: '4歳以上', 人数: 4 },
    ],
    // 時刻ごとの登園率（%）。次の時刻まで同じ率
    登園率: [
      ['07:00', 10], ['07:30', 25], ['08:00', 50], ['08:30', 80], ['09:00', 100],
      ['16:00', 90], ['16:30', 75], ['17:00', 60], ['17:30', 40], ['18:00', 25],
      ['18:30', 15], ['19:00', 5], ['19:30', 0],
    ],
    土曜登園率: 30,              // 平日に対する土曜の割合（%）
  };
  const AGE_GROUPS = ['0歳', '1・2歳', '3歳', '4歳以上'];

  // 勤務パターンの初期値（たの津の勤務表の凡例）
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

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function mergeRules(r) {
    const out = clone(DEFAULT_RULES);
    if (!r) return out;
    r = clone(r);
    // 最初に入れていた仮の加算一覧のままなら、新しい一覧にする
    if (Array.isArray(r.加算一覧) && r.加算一覧.length === 11 && r.加算一覧[0] === '処遇改善等加算Ⅱ（副主任保育士等）') delete r.加算一覧;
    // 以前の形（平日・土曜共通）を、平日・土曜別に直す
    const ba = r.休みの前後;
    if (ba && !ba.平日 && ('前日早く' in ba || '翌日遅く' in ba)) {
      const t = { 前日早く: !!ba.前日早く, 翌日遅く: !!ba.翌日遅く };
      r.休みの前後 = { 平日: clone(t), 土曜: clone(t) };
    }
    if (Array.isArray(r.番の組み方) && r.番の組み方.some(x => !x.曜日 || x.曜日 === '毎日')) {
      const l = [];
      r.番の組み方.forEach(x => { if (!x.曜日 || x.曜日 === '毎日') { l.push(Object.assign({}, x, { 曜日: '平日' })); l.push(Object.assign({}, x, { 曜日: '土曜' })); } else l.push(x); });
      r.番の組み方 = l;
    }
    Object.keys(r).forEach(k => {
      if (r[k] && typeof r[k] === 'object' && !Array.isArray(r[k]) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
        out[k] = Object.assign(out[k], r[k]);
      } else if (r[k] !== undefined && r[k] !== null && r[k] !== '') {
        out[k] = r[k];
      }
    });
    return out;
  }

  // ---------- 時刻 ----------
  function toMin(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }
  function fromMin(m) {
    return String(Math.floor(m / 60)) + ':' + String(m % 60).padStart(2, '0');
  }
  function daysIn(ym) { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); }
  function dateStr(ym, d) { return ym + '-' + String(d).padStart(2, '0'); }
  function weekday(ds) { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d).getDay(); }
  function rdown1(x) { return Math.floor(x * 10 + 1e-9) / 10; }

  // ---------- セルの解釈 ----------
  // kind: empty / work / off(公休) / offreq(希望休) / paid(有給) / half(半休) / special(特別休暇) / unknown
  function cellInfo(cell, patMap) {
    if (!cell || !cell.記号) return { kind: 'empty' };
    const adj = Number(cell.調整) || 0;
    const p = patMap[cell.記号];
    if (p) {
      if (p.種別 === '勤務') {
        const s = toMin(p.開始), e = toMin(p.終了);
        if (s == null || e == null) return { kind: 'work', pat: p, start: null, end: null, hours: (Number(p.実働時間) || 8) + adj };
        const span = (e - s) / 60;
        const hours = (Number(p.実働時間) || (span > 6 ? span - 1 : span)) + adj;
        return { kind: 'work', pat: p, start: s, end: e + adj * 60, hours, late: p.遅番フラグ === '1' };
      }
      const k = { '公休': 'off', '希望休': 'offreq', '有給': 'paid', '半休': 'half', '特別休暇': 'special' }[p.種別];
      return { kind: k || 'unknown', pat: p };
    }
    // 半休との組み合わせ（例：1半＝1番の前半だけ勤務、半5＝5番の後半だけ勤務）
    // 勤務パターンに「1半」などを時刻つきで登録した場合は、そちらが優先
    const hm = /^(.+)半$/.exec(cell.記号) || /^半(.+)$/.exec(cell.記号);
    if (hm && patMap[hm[1]] && patMap[hm[1]].種別 === '勤務') {
      const p0 = patMap[hm[1]];
      const s = toMin(p0.開始), e = toMin(p0.終了);
      const full = Number(p0.実働時間) || (s != null && e != null ? ((e - s) / 60 > 6 ? (e - s) / 60 - 1 : (e - s) / 60) : 8);
      const h = full / 2;
      const front = cell.記号.endsWith('半');
      if (s == null || e == null) return { kind: 'work', pat: p0, start: null, end: null, hours: h + adj, half: true, halfRest: h };
      const start = front ? s : e - h * 60, end = (front ? s + h * 60 : e) + adj * 60;
      return { kind: 'work', pat: p0, start, end, hours: h + adj, half: true, halfRest: h, late: !front && p0.遅番フラグ === '1' };
    }
    // 時刻を直接入れたセル（例：8:00-16:00）
    const m = /^(\d{1,2}:\d{2})\s*[-~〜～]\s*(\d{1,2}:\d{2})$/.exec(cell.記号);
    if (m) {
      const s = toMin(m[1]), e = toMin(m[2]);
      const span = (e - s) / 60;
      return { kind: 'work', pat: null, start: s, end: e + adj * 60, hours: (span > 6 ? span - 1 : span) + adj, custom: true };
    }
    return { kind: 'unknown' };
  }
  const isHoliday = k => k === 'off' || k === 'offreq';   // 休日数に数える（Excelと同じく有給は含めない）

  // ---------- 配置区分 ----------
  function category(st) {
    return { '保育士': 'H', 'みなし保育士': 'M', '子育て支援員': 'K' }[st.配置区分] || '';
  }

  // ---------- 時間帯ごとの必要数 ----------
  function rateAt(rules, minute) {
    let r = 0;
    rules.登園率.forEach(([t, v]) => { const m = toMin(t); if (m != null && m <= minute) r = Number(v) || 0; });
    return r;
  }
  function hhmm(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
  //  minus: { 年齢区分: 人数 } … 職員の子どもが親と一緒に降園して減る人数
  function enrollBy(rules) { const e = {}; AGE_GROUPS.forEach(a => e[a] = 0); (rules.児童 || []).forEach(c => { if (e[c.区分] !== undefined) e[c.区分] += Number(c.人数) || 0; }); return e; }
  function needAt(rules, minute, isSat, minus) {
    const g = {}; AGE_GROUPS.forEach(a => g[a] = 0);
    let total = 0;
    const stay = rules.滞在;
    if (stay && stay.平日) {
      // 登降園の記録（CSV）から計算した、時間帯ごとの園児数
      const row = ((isSat ? stay.土曜 : stay.平日) || {})[hhmm(minute)] || {};
      // 在籍人数に合わせる：読み込んだときの在籍（stay.在籍）と今の在籍の比で増やす・減らす（新年度など）
      const adj = stay.在籍調整 && stay.在籍 ? enrollBy(rules) : null;
      let rate = null;
      AGE_GROUPS.forEach(a => {
        let v = Number(row[a]) || 0;
        if (adj) {
          const was = Number(stay.在籍[a]) || 0, now = adj[a] || 0;
          if (was > 0) v = Math.ceil(v * now / was - 1e-9);
          else if (now > 0) {   // 記録のときにいなかった年齢：割合で見込む
            if (rate == null) { rate = rateAt(rules, minute); if (isSat) rate = rate * (Number(rules.土曜登園率) || 0) / 100; }
            v = Math.ceil(now * rate / 100 - 1e-9);
          }
        }
        g[a] = v; total += v;
      });
    } else {
      let rate = rateAt(rules, minute);
      if (isSat) rate = rate * (Number(rules.土曜登園率) || 0) / 100;
      (rules.児童 || []).forEach(c => { if (g[c.区分] !== undefined) g[c.区分] += Number(c.人数) || 0; });
      AGE_GROUPS.forEach(a => { g[a] = Math.ceil(g[a] * rate / 100 - 1e-9); total += g[a]; });
    }
    if (minus) AGE_GROUPS.forEach(a => { const d = Math.min(g[a], Number(minus[a]) || 0); if (d > 0) { g[a] -= d; total -= d; } });
    if (total === 0) return { need: 0, children: 0, groups: g };
    let x = 0;
    AGE_GROUPS.forEach(a => { const d = Number(rules.割る数[a]) || 1; x += rdown1(g[a] / d); });
    const need = Math.max(Number(rules.最低人数) || 2, Math.round(x + 1));
    return { need, children: total, groups: g };
  }

  // ---------- 登降園の記録から、時間帯ごとの園児数を出す ----------
  //  records: [{ date:'2026-04-01', group:'0歳', in: 分, out: 分 }]
  //  stat: 'avg'（平均）/ 'p90'（多い日：9割の日はこの人数以下）/ 'max'（いちばん多い日）
  //  30分の枠に少しでもいれば、その枠にいると数える（配置は多めに見ておく）
  //  split: { 年齢区分: 割合 } を渡すと、年齢を分けずに数えた人数を、この割合で年齢区分に分ける（切り上げ）
  function stayFromRecords(records, stat, split) {
    if (split) {
      const res = stayFromRecords(records.map(r => Object.assign({}, r, { group: AGE_GROUPS[0] })), stat);
      if (!res) return null;
      ['平日', '土曜'].forEach(type => Object.keys(res[type]).forEach(k => {
        const total = res[type][k][AGE_GROUPS[0]] || 0, row = {};
        AGE_GROUPS.forEach(g => { const v = Math.ceil(total * (split[g] || 0) - 1e-9); if (v) row[g] = v; });
        res[type][k] = row;
      }));
      res.分け方 = '在籍の割合';
      return res;
    }
    const byDay = {};
    records.forEach(r => {
      if (!r.date || r.in == null || r.out == null || r.out <= r.in || !AGE_GROUPS.includes(r.group)) return;
      const d = byDay[r.date] = byDay[r.date] || {};
      for (let t = Math.floor(r.in / 30) * 30; t < r.out; t += 30) {
        const k = hhmm(t);
        const row = d[k] = d[k] || {};
        row[r.group] = (row[r.group] || 0) + 1;
      }
    });
    const res = { 平日: {}, 土曜: {}, 日数: { 平日: 0, 土曜: 0 }, 基準: stat };
    const dates = Object.keys(byDay).sort();
    if (!dates.length) return null;
    res.期間 = dates[0] + '〜' + dates[dates.length - 1];
    ['平日', '土曜'].forEach(type => {
      const ds = dates.filter(ds => { const w = weekday(ds); return type === '土曜' ? w === 6 : w >= 1 && w <= 5; });
      res.日数[type] = ds.length;
      if (!ds.length) return;
      for (let t = 5 * 60; t < 23 * 60; t += 30) {
        const k = hhmm(t);
        const row = {};
        let any = false;
        AGE_GROUPS.forEach(g => {
          const vals = ds.map(d => ((byDay[d][k] || {})[g]) || 0).sort((a, b) => a - b);
          let v;
          if (stat === 'max') v = vals[vals.length - 1];
          else if (stat === 'avg') v = Math.ceil(vals.reduce((a, b) => a + b, 0) / vals.length - 1e-9);
          else v = vals[Math.max(0, Math.ceil(vals.length * 0.9) - 1)];
          if (v) { row[g] = v; any = true; }
        });
        if (any) res[type][k] = row;
      }
    });
    return res;
  }

  // ---------- 細かいルール（園ごとに追加する定型ルール） ----------
  //  種類: 番の人数 / 時間帯の人数 / 同時に休まない / 番の回数
  const offLike = k => k === 'off' || k === 'offreq' || k === 'paid' || k === 'special';
  function activeRules(rules, kind) {
    return (rules.細かいルール || []).filter(r => !r.無効 && (!kind || r.種類 === kind));
  }
  // 細かいルール「休みにしない日」：その日が当てはまるか
  function noOffDayMatch(rules, r, day, days) {
    const ev = rules.行事 || {};
    if (r.対象 === '行事の日') return !!ev[day.ds];
    if (r.対象 === '行事の前の日') { const nx = days[day.d]; return !!(nx && ev[nx.ds]); }
    if (r.対象 === '曜日') return (r.曜日 || []).includes(day.wd);
    return (r.日 || []).map(Number).includes(day.d);
  }
  // 同じクラスかどうかを見るためのキー（合同クラスはまとめて1つ）
  function clsGroupKey(rules, cls) {
    const c = String(cls || '').trim(); if (!c) return '';
    const g = (rules.合同クラス || []).find(a => Array.isArray(a) && a.length >= 2 && a.includes(c));
    return g ? 'G:' + g.slice().sort().join('+') : c;
  }
  function cmpBad(n, want, cmp) { return cmp === '以下' ? n > want : cmp === 'ちょうど' ? n !== want : n < want; }
  // その日の定型ルール違反
  //   ws: その日の勤務者 [{st, info, cat}]、counts: 30分ごと [{t, c:{H,M,K,all}}]、offOf(職員id): その日休みか
  function dayRuleProblems(rules, day, ws, counts, offOf, nameOf) {
    const out = [];
    activeRules(rules).forEach(r => {
      if (r.曜日 && r.曜日.length && !r.曜日.includes(day.wd)) return;
      const lv = r.レベル === '注意' ? 'warn' : 'error';
      const want = Number(r.人数) || 0;
      if (r.種類 === '番の人数') {
        const n = ws.filter(w => w.info.pat && w.info.pat.記号 === String(r.番) && (r.対象 !== '保育士' || w.cat === 'H')).length;
        if (cmpBad(n, want, r.比較)) out.push({ level: lv, msg: `${r.番}番の${r.対象 === '保育士' ? '保育士' : '人数'}が${n}名です（ルール：${want}名${r.比較 || '以上'}）` });
      } else if (r.種類 === '時間帯の人数') {
        const from = toMin(r.開始), to = toMin(r.終了);
        if (from == null || to == null) return;
        let worst = null, at = null;
        counts.forEach(x => {
          if (x.t < from || x.t + 30 > to) return;
          const v = r.対象 === '保育士' ? x.c.H + Math.min(x.c.M, 1) : r.対象 === '全職員' ? x.c.all : x.c.H + x.c.K + Math.min(x.c.M, 1);
          if (v < want && (worst == null || v < worst)) { worst = v; at = x.t; }
        });
        if (worst != null) out.push({ level: lv, msg: `${fromMin(at)}ごろの${r.対象 || '保育従事者'}が${worst}名です（ルール：${r.開始}〜${r.終了}は${want}名以上）` });
      } else if (r.種類 === '同時に休まない' && offOf) {
        const ids = r.職員 || [];
        const max = r.人数 === '' || r.人数 == null ? 1 : Number(r.人数);
        const offs = ids.filter(id => offOf(id));
        if (ids.length >= 2 && offs.length > max) out.push({ level: lv, msg: `${offs.map(id => nameOf ? nameOf(id) : id).join('・')}が同じ日に休みです（ルール：同時に休めるのは${max}名まで）` });
      }
    });
    return out;
  }

  // 配置の条件（A1〜A3）を満たしているか
  let H_RATIO = 0.5;   // prepare() でルールから設定
  function slotCheck(c, need) {
    if (need <= 0) return { ok: true, slack: 99, problems: [] };
    // みなし保育士（看護師・准看護師）は1名まで保育士として数える。2人目からは配置に数えない
    const hEff = c.H + Math.min(c.M, 1);
    const total = hEff + c.K;
    const problems = [];
    if (total < need) problems.push('保育従事者不足');
    const needH = Math.max(1, Math.ceil(need * H_RATIO - 1e-9));
    if (hEff < needH) problems.push(H_RATIO > 0.5 ? `保育士が${Math.round(H_RATIO * 100)}%未満` : '保育士が半数未満');
    if (c.H < 1) problems.push('保育士不在');
    const slack = Math.min(total - need, hEff - needH);
    return { ok: problems.length === 0, slack, problems };
  }

  function slotList(rules, isSat) {
    const s = toMin(rules.開所);
    const e = (isSat && toMin(rules.土曜閉所) != null) ? toMin(rules.土曜閉所) : toMin(rules.閉所);
    const out = [];
    for (let t = s; t + 30 <= e; t += 30) out.push(t);
    return out;
  }

  // ---------- 時間希望の解釈 ----------
  function parseTimeReq(v) {
    const s = String(v || '');
    let m = /(\d{1,2}:\d{2})\s*まで/.exec(s);
    if (m) return { endBy: toMin(m[1]) };
    m = /(\d{1,2}:\d{2})\s*から/.exec(s);
    if (m) return { startFrom: toMin(m[1]) };
    return null;
  }
  function fitsTimeReq(info, req) {
    if (!req || info.kind !== 'work' || info.start == null) return true;
    const tr = parseTimeReq(req.値);
    if (!tr) return true;
    if (tr.endBy != null && info.end > tr.endBy) return false;
    if (tr.startFrom != null && info.start < tr.startFrom) return false;
    return true;
  }

  // ---------- 共通の準備 ----------
  function prepare(ctx) {
    const rules = mergeRules(ctx.rules);
    // 加算に入る職員（個人条件の「加算」あり）は、配置基準の人数に数えない
    ctx.staff = (ctx.staff || []).map(st => ((ctx.conds && ctx.conds[st.id] && ctx.conds[st.id].加算) || []).length ? Object.assign({}, st, { 配置区分: '加算職員' }) : st);
    // 給食室・事務室など（ルールの「数えないクラス」）の職員は、配置基準にも番の人数にも数えない
    const noCls = rules.数えないクラス || [];
    const isNoCls = cls => clsMatch(noCls, cls);
    ctx.staff = ctx.staff.map(st => (isNoCls(st.担当クラス) || isDirector(noCls, st)) ? Object.assign({}, st, { 配置区分: '加算職員', 数えない: true }) : st);
    H_RATIO = Math.min(1, Math.max(0, (Number(rules.時間帯の保育士割合) || 50) / 100));
    const patMap = {};
    ctx.patterns.forEach(p => patMap[p.記号] = p);
    const n = daysIn(ctx.ym);
    const days = [];
    for (let d = 1; d <= n; d++) {
      const ds = dateStr(ctx.ym, d), wd = weekday(ds);
      const open = !(rules.休園曜日 || []).includes(wd) && !(ctx.holidays && ctx.holidays[ds]);
      days.push({ ds, d, wd, open, sat: wd === 6 });
    }
    days.forEach(day => { day.slots = slotList(rules, day.sat); });
    const slots = slotList(rules, false);
    return { rules, patMap, days, slots };
  }

  // クラス名がリストに当てはまるか（給食室は「調理」「厨房」、事務室は「事務」などの書き方も当てはまる）
  function clsMatch(list, cls) {
    return !!cls && (list || []).some(c => c === cls || (c === '給食室' && /給食|調理|厨房/.test(cls)) || (c === '事務室' && /事務/.test(cls)));
  }
  // リストに「園長」があるとき、職種（または担当クラス）が園長の職員
  function isDirector(list, st) { return (list || []).includes('園長') && (String(st.職種名 || '').trim() === '園長' || String(st.担当クラス || '').trim() === '園長'); }
  function condOf(ctx, sid) { return (ctx.conds && ctx.conds[sid]) || {}; }
  // ---------- 職員の子ども（園に通っている子どもは、親の退勤と一緒に降園する） ----------
  function kidsOf(ctx, sid) { const k = condOf(ctx, sid).子ども; return k && AGE_GROUPS.some(a => Number(k[a]) > 0) ? k : null; }
  //  その日、時刻 t（30分枠の始まり）に減る園児数を返す関数。親が退勤した枠から減らす。親が休みの日は（設定があれば）一日いない
  function kidsMinusDay(ctx, staff, day, cellAt, patMap) {
    const list = [];
    staff.forEach(st => {
      const k = kidsOf(ctx, st.id); if (!k) return;
      const info = cellInfo(cellAt(st.id, day.ds), patMap);
      if (info.kind === 'work' && info.end != null) list.push({ from: info.end, k });
      else if (offLike(info.kind) && condOf(ctx, st.id).子ども休む !== false) list.push({ from: -1, k });
    });
    if (!list.length) return () => null;
    return t => { const m = {}; list.forEach(x => { if (t >= x.from) AGE_GROUPS.forEach(a => { m[a] = (m[a] || 0) + (Number(x.k[a]) || 0); }); }); return m; };
  }
  function offTarget(ctx, sid, days) {
    const c = condOf(ctx, sid);
    if (c.公休数 !== undefined && c.公休数 !== '') return Number(c.公休数);
    if (ctx.month && ctx.month.公休数 !== '' && ctx.month.公休数 != null) return Number(ctx.month.公休数);
    return days.filter(d => !d.open || d.sat).length;
  }
  function allowedPatterns(ctx, sid, patterns) {
    const work = patterns.filter(p => p.種別 === '勤務' && toMin(p.開始) != null);
    const list = condOf(ctx, sid).入れる番;
    if (Array.isArray(list) && list.length) return work.filter(p => list.includes(p.記号));
    // 指定がなければ8時間勤務のパターン（短時間勤務は個人条件で指定した人だけ）
    return work.filter(p => !p.実働時間 || Number(p.実働時間) >= 8);
  }

  // ============================================================
  //  判定・集計
  // ============================================================
  // 「早番」「遅番」の希望（番希望の値が「早番」「遅番」）を、その日の番の記号にする。遅番は遅番の印のある番ならどれでもよい（anyLate）
  function resolveWishes(rq, rules, days) {
    const out = {};
    Object.keys(rq || {}).forEach(sid => {
      out[sid] = {};
      Object.keys(rq[sid] || {}).forEach(ds => {
        const r = rq[sid][ds];
        if (r && r.種別 === '番希望' && (r.値 === '早番' || r.値 === '遅番')) {
          const day = days.find(d => d.ds === ds) || { sat: new Date(ds).getDay() === 6 };
          out[sid][ds] = r.値 === '早番'
            ? Object.assign({}, r, { 値: String(rules.早番.番), wish: '早番' })
            : Object.assign({}, r, { 値: String(day.sat ? rules.遅番.土曜 : rules.遅番.平日), wish: '遅番', anyLate: true });
        } else out[sid][ds] = r;
      });
    });
    return out;
  }

  function evaluate(ctx) {
    const { rules, patMap, days, slots } = prepare(ctx);
    const staff = ctx.staff;
    const sh = ctx.shifts || {};
    const rq = resolveWishes(ctx.requests || {}, rules, days);
    const consulted = (ctx.rules || {}).相談済み || {};   // 希望とちがうのを相談済みにしたマス（照合しない）
    const issues = [];
    const cellFlags = {};
    const flag = (sid, ds, level, msg) => {
      ((cellFlags[sid] = cellFlags[sid] || {})[ds] = cellFlags[sid][ds] || []).push({ level, msg });
    };
    const workPats = ctx.patterns.filter(p => p.種別 === '勤務');

    // ---- 職員ごと ----
    const staffSum = {};
    staff.forEach(st => {
      const sid = st.id, c = condOf(ctx, sid);
      const row = (sh[sid] || {});
      const sum = { off: 0, work: 0, sat: 0, paid: 0, special: 0, half: 0, perPat: {}, late: 0, hours: 0, empty: 0, assigned: 0, salary: null, fte: null };
      let run = 0, runStart = null;
      const limit = Number(c.連勤上限) || Number(rules.連勤上限) || 99;
      const soft = Number(c.連勤配慮) || 0, softRuns = [];
      const allowed = allowedPatterns(ctx, sid, ctx.patterns).map(p => p.記号);
      const restrictPats = Array.isArray(c.入れる番) && c.入れる番.length;
      let halfPaidH = 0, fullDays = 0, fullH = 0;   // 常勤換算用：半休で休んだ時間、1日勤務の日数と時間
      days.forEach((day, i) => {
        const cell = row[day.ds];
        const info = cellInfo(cell, patMap);
        const req = (rq[sid] || {})[day.ds];
        if (info.kind !== 'empty') sum.assigned++;
        if (isHoliday(info.kind)) sum.off++;
        if (info.kind === 'paid') sum.paid++;
        if (info.kind === 'special') sum.special++;
        if (info.kind === 'half') { sum.half++; sum.hours += 4; halfPaidH += 4; }
        if (info.half && info.halfRest) halfPaidH += info.halfRest;   // 「1半」など：休んだ半分
        if (info.kind === 'work' && !info.half) { fullDays++; fullH += info.hours; }
        if (info.half) sum.half++;
        if (day.sat && (isHoliday(info.kind) || info.kind === 'paid' || info.kind === 'special')) sum.sat++;
        if (info.kind === 'work') {
          sum.hours += info.hours;
          if (info.pat) sum.perPat[info.pat.記号] = (sum.perPat[info.pat.記号] || 0) + 1;
          if (info.late) sum.late++;
          if (!day.open) flag(sid, day.ds, 'warn', '休園日に勤務が入っています');
          if (restrictPats && info.pat && !allowed.includes(info.pat.記号)) flag(sid, day.ds, 'error', `入れない番（${info.pat.記号}）です`);
          if ((c.固定休 || []).includes(day.wd)) flag(sid, day.ds, 'error', '固定休の曜日に勤務が入っています');
          if (rules.遅番の翌日早番NG !== false && !st.数えない && i > 0 && info.pat && info.pat.記号 === String(rules.早番.番)) {
            const pd = days[i - 1], pi = cellInfo(row[pd.ds], patMap);
            if (pi.kind === 'work' && pi.pat && (pi.pat.遅番フラグ === '1' || pi.pat.記号 === String(pd.sat ? rules.遅番.土曜 : rules.遅番.平日))) flag(sid, day.ds, 'error', '遅番の次の日に早番が入っています');
          }
        }
        if (info.kind === 'empty' && day.open) sum.empty++;
        if (info.kind === 'unknown') flag(sid, day.ds, 'warn', `「${cell.記号}」は勤務パターンにない記号です`);
        // 希望との照合
        if (req && !consulted[sid + '|' + day.ds]) {   // 相談済みのマスは照合しない
          if (req.種別 === '休み希望' && (info.kind === 'work' || info.kind === 'half')) flag(sid, day.ds, 'error', '休み希望の日に勤務が入っています');
          if (req.種別 === '有給希望' && info.kind !== 'paid' && info.kind !== 'empty') flag(sid, day.ds, 'warn', '有給希望の日です');
          if (req.種別 === '夏季休暇希望' && info.kind !== 'special' && info.kind !== 'empty') flag(sid, day.ds, 'warn', '夏季休暇の希望の日です');
          if ((req.種別 === '午前半休希望' || req.種別 === '午後半休希望') && info.kind !== 'empty' && !info.half && info.kind !== 'half')
            flag(sid, day.ds, 'warn', `${req.種別 === '午前半休希望' ? '午前' : '午後'}半休の希望の日です`);
          if (req.種別 === '番希望' && info.kind === 'work' && info.pat && info.pat.記号 !== req.値 && !(req.anyLate && info.late))
            flag(sid, day.ds, 'warn', req.wish ? `${req.wish}の希望です` : `${req.値}番の希望です`);
          if (req.種別 === '時間希望' && !fitsTimeReq(info, req)) flag(sid, day.ds, 'warn', `時間の希望（${req.値}）に合っていません`);
        }
        // 連勤
        const working = info.kind === 'work' || info.kind === 'half';
        if (working) { if (run === 0) runStart = i; run++; } else run = 0;
        if (run === limit + 1) flag(sid, day.ds, 'warn', `${limit}連勤を超えています`);
        // 連勤の負担を減らしたい人：決めた日数から「注意」
        if (soft && run >= soft && run <= limit) { softRuns.push(run); if (run === soft) flag(sid, day.ds, 'warn', `${run}連勤です（連勤は避けたい人）`); }
      });
      sum.work = days.length - sum.off;   // Excelと同じ：月の日数 − 休日数（有給は出勤に数える）
      const target = offTarget(ctx, sid, days);
      sum.offTarget = target;
      const fixedDays = days.length - target;
      // 常勤換算：有給・半休は出勤あつかい。有給はその人のその月の1日あたりの勤務時間（なければ8時間）、半休は休んだ半分の時間を足す
      const paidH = sum.paid * (fullDays ? Math.min(8, fullH / fullDays) : 8);
      sum.fteHours = sum.hours + paidH + halfPaidH;
      sum.fte = fixedDays > 0 ? sum.fteHours / (fixedDays * 8) : null;
      if (c.時給) sum.salary = Math.round(sum.hours * Number(c.時給));

      const name = st.職員名;
      const push = (level, msg) => issues.push({ level, sid, msg: `${name}：${msg}` });
      if (sum.assigned > 0) {
        if (sum.off !== target) push('error', `休日数が${sum.off}日です（公休数${target}日）`);
        if (sum.empty) push('warn', `未入力の日が${sum.empty}日あります`);
        if (soft && softRuns.length) push('warn', `${soft}連勤以上の日が${softRuns.length}日あります（連勤は避けたい人）`);
        if (c.月時間下限 && sum.hours < Number(c.月時間下限)) push('error', `労働時間${sum.hours}時間が下限（${c.月時間下限}時間）未満です`);
        if (c.月時間上限 && sum.hours > Number(c.月時間上限)) push('warn', `労働時間${sum.hours}時間が上限（${c.月時間上限}時間）を超えています`);
        if (sum.salary != null && c.月給与上限 && sum.salary > Number(c.月給与上限)) push('error', `給与目安${sum.salary.toLocaleString()}円が上限（${Number(c.月給与上限).toLocaleString()}円）を超えています`);
      }
      staffSum[sid] = sum;
    });

    // 細かいルール：番の回数（職員ごと・月あたり）
    activeRules(rules, '番の回数').forEach(r => {
      const lv = r.レベル === '注意' ? 'warn' : 'error';
      const want = Number(r.人数) || 0;
      const ids = r.職員 && r.職員.length ? r.職員 : staff.map(s => s.id);
      ids.forEach(sid => {
        const st = staff.find(s => s.id === sid), sum = staffSum[sid];
        if (!st || !sum || !sum.assigned) return;
        const n = r.番 === '遅番' ? sum.late : (sum.perPat[r.番] || 0);
        if (cmpBad(n, want, r.比較 || '以下')) issues.push({ level: lv, sid, msg: `${st.職員名}：${r.番 === '遅番' ? '遅番' : r.番 + '番'}が${n}回です（ルール：月${want}回${r.比較 || '以下'}）` });
      });
    });

    // 細かいルール：同じ番の連続・曜日の番・休みにしない日
    const nameOf = sid => (staff.find(s => s.id === sid) || {}).職員名 || '';
    const symOfCell = (sid, ds) => { const i = cellInfo((sh[sid] || {})[ds], patMap); return i.kind === 'work' && i.pat ? String(i.pat.記号) : ''; };
    activeRules(rules, '同じ番の連続').forEach(r => {
      const lv = r.レベル === '注意' ? 'warn' : 'error', max = Number(r.日数) || 2;
      const ids = r.職員 && r.職員.length ? r.職員 : staff.map(s => s.id);
      ids.forEach(sid => {
        let run = [];
        const end = () => { if (run.length > max) { issues.push({ level: lv, sid, msg: `${nameOf(sid)}：${r.番}番が${run.length}日続いています（ルール：続けて${max}日まで）` }); run.slice(max).forEach(ds => flag(sid, ds, lv, `${r.番}番が続いています（${max}日まで）`)); } run = []; };
        days.forEach(day => { if (symOfCell(sid, day.ds) === String(r.番)) run.push(day.ds); else end(); });
        end();
      });
    });
    activeRules(rules, '曜日の番').forEach(r => {
      const lv = r.レベル === '注意' ? 'warn' : 'error';
      (r.職員 || []).forEach(sid => days.forEach(day => {
        if (!day.open || !(r.曜日 || []).includes(day.wd)) return;
        const v = symOfCell(sid, day.ds);
        if (v && v !== String(r.番)) { issues.push({ level: lv, sid, ds: day.ds, msg: `${nameOf(sid)}：${day.d}日は${r.番}番のルールです（${v}番）` }); flag(sid, day.ds, lv, `この曜日は${r.番}番のルールです`); }
      }));
    });
    activeRules(rules, '休みにしない日').forEach(r => {
      const lv = r.レベル === '注意' ? 'warn' : 'error';
      const ids = r.職員 && r.職員.length ? r.職員 : staff.map(s => s.id);
      days.forEach(day => {
        if (!day.open || !noOffDayMatch(rules, r, day, days)) return;
        ids.forEach(sid => { const st = staff.find(s => s.id === sid); if (!st) return;
          if (cellInfo((sh[sid] || {})[day.ds], patMap).kind === 'off') { issues.push({ level: lv, sid, ds: day.ds, msg: `${st.職員名}：${day.d}日は休みにしない日です` }); flag(sid, day.ds, lv, '休みにしない日です'); } });
      });
    });

    // 偏り（遅番・土曜休み）
    const active = staff.filter(st => staffSum[st.id].assigned > 0);
    const lateable = active.filter(st => allowedPatterns(ctx, st.id, ctx.patterns).some(p => p.遅番フラグ === '1'));
    if (lateable.length >= 2) {
      const avg = lateable.reduce((a, st) => a + staffSum[st.id].late, 0) / lateable.length;
      lateable.forEach(st => { if (staffSum[st.id].late - avg >= 2) issues.push({ level: 'warn', sid: st.id, msg: `${st.職員名}：遅番が多めです（${staffSum[st.id].late}回・平均${avg.toFixed(1)}回）` }); });
    }
    if (active.length >= 2) {
      const avg = active.reduce((a, st) => a + staffSum[st.id].sat, 0) / active.length;
      active.forEach(st => { if (avg - staffSum[st.id].sat >= 1.5) issues.push({ level: 'warn', sid: st.id, msg: `${st.職員名}：土曜休みが少なめです（${staffSum[st.id].sat}回・平均${avg.toFixed(1)}回）` }); });
    }
    // セル単位の問題も一覧に入れる
    staff.forEach(st => {
      Object.entries(cellFlags[st.id] || {}).forEach(([ds, list]) => list.forEach(f =>
        issues.push({ level: f.level, sid: st.id, ds, msg: `${st.職員名} ${Number(ds.slice(8))}日：${f.msg}` })));
    });

    // ---- 日ごと ----
    const daySum = {};
    const anyAssigned = active.length > 0;
    days.forEach(day => {
      const res = { open: day.open, perPat: {}, workers: 0, placed: 0, offCount: 0, classWork: {}, classOff: {}, problems: [], slots: [], breaks: [], breakFails: [], peakNeed: 0, minSlack: null, status: 'ok' };
      const workers = [];
      staff.forEach(st => {
        const info = cellInfo((sh[st.id] || {})[day.ds], patMap);
        const cls = st.担当クラス || '';
        if (info.kind === 'work') {
          if (!st.数えない) res.workers++;   // 出勤人数：数えない職員（給食室・事務室・園長など）は入れない
          if (category(st)) res.placed++;   // 配置人数：配置基準に数える人（保育士・みなし・支援員）
          if (!st.数えない) {
            if (info.pat) res.perPat[info.pat.記号] = (res.perPat[info.pat.記号] || 0) + 1;
            if (info.start != null) workers.push({ st, info, cat: category(st) });
          }
          if (cls) res.classWork[cls] = (res.classWork[cls] || 0) + 1;
        } else if (info.kind !== 'empty') {
          if (!st.数えない) res.offCount++;   // 休みの人数も、数えない職員は入れない
          if (cls) res.classOff[cls] = (res.classOff[cls] || 0) + 1;
        }
      });
      if (!day.open || !anyAssigned) { res.status = day.open ? 'none' : 'closed'; daySum[day.ds] = res; return; }

      const D = Number(day.d);
      const add = (level, msg) => { res.problems.push({ level, msg }); issues.push({ level, ds: day.ds, msg: `${D}日：${msg}` }); };

      // 早番
      const early = workers.filter(w => w.info.pat && w.info.pat.記号 === String(rules.早番.番));
      if (early.length < Number(rules.早番.人数)) add('error', `早番（${rules.早番.番}番）が${early.length}名です（必要${rules.早番.人数}名）`);
      res.noH = {};   // 保育士がいない早番・最終の番の記号（表の下の番ごとの人数の欄に「保育士不在」と出す）
      if (early.length && !early.some(w => w.cat === 'H')) { add('error', '早番に保育士がいません（保不在）'); res.noH[String(rules.早番.番)] = true; }
      // 最終の番
      if (workers.length) {
        const maxEnd = Math.max(...workers.map(w => w.info.end));
        const last = workers.filter(w => w.info.end === maxEnd);
        const lname = last[0].info.pat ? last[0].info.pat.記号 + '番' : fromMin(maxEnd) + 'まで';
        if (last.length < Number(rules.遅番.人数)) add('error', `最終の番（${lname}）が${last.length}名です（必要${rules.遅番.人数}名）`);
        if (!last.some(w => w.cat === 'H')) { add('error', `最終の番（${lname}）に保育士がいません（保不在）`); last.forEach(w => { if (w.info.pat) res.noH[w.info.pat.記号] = true; }); }
      }

      // 30分ごとの配置
      let badFrom = null, badMsg = '';
      const flush = (t) => { if (badFrom != null) { add('error', `${fromMin(badFrom)}〜${fromMin(t)} ${badMsg}`); badFrom = null; } };
      const counts = [];
      const km = kidsMinusDay(ctx, staff, day, (sid, ds) => (sh[sid] || {})[ds], patMap);
      day.slots.forEach((t, i) => {
        const { need, children } = needAt(rules, t, day.sat, km(t));
        const c = { H: 0, M: 0, K: 0, all: 0 };
        workers.forEach(w => { if (w.info.start <= t && w.info.end >= t + 30) { c.all++; if (w.cat) c[w.cat]++; } });
        const chk = slotCheck(c, need);
        counts.push({ t, need, children, c, chk });
        res.slots.push({ t, need, children, H: c.H, M: c.M, K: c.K, all: c.all, ok: chk.ok, slack: need ? chk.slack : null, problems: chk.problems });
        if (need > res.peakNeed) res.peakNeed = need;
        if (need) res.minSlack = res.minSlack == null ? chk.slack : Math.min(res.minSlack, chk.slack);
        const msg = chk.problems.join('・');
        if (!chk.ok) {
          if (badFrom == null) { badFrom = t; badMsg = msg; }
          else if (msg !== badMsg) { flush(t); badFrom = t; badMsg = msg; }
        } else flush(t);
      });
      flush(day.slots.length ? day.slots[day.slots.length - 1] + 30 : 0);

      // 休憩（ルールでオンのときだけ。配置が足りている日だけ判定）
      if (rules.休憩を判定する && !res.problems.some(p => p.msg.includes('〜'))) {
        const br = planBreaks(rules, workers, counts);
        res.breaks = br.assigned;
        res.breakFails = br.failed;
        br.failed.forEach(f => add('error', `${f.st.職員名}さんの休憩を回せません（${fromMin(f.from)}〜${fromMin(f.to)}の間に余裕なし）`));
      }
      const nameOf = id => (staff.find(s => s.id === id) || {}).職員名 || '';
      dayRuleProblems(rules, day, workers, counts, id => offLike(cellInfo((sh[id] || {})[day.ds], patMap).kind), nameOf).forEach(p => add(p.level, p.msg));
      res.status = res.problems.some(p => p.level === 'error') ? 'error' : res.problems.length ? 'warn' : 'ok';
      daySum[day.ds] = res;
    });

    issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
    // ---- 月の保育士比率（月次報告と同じ見方：常勤換算） ----
    //  必要な保育従事者数＝在籍人数から（年齢区分ごとの人数÷割る数を小数第1位で切り捨て）の合計＋1を四捨五入
    //  保育士の常勤換算＝保育士の常勤換算の合計＋みなし保育士（1名まで）。加算職員・数えないクラスは入れない
    const monthly = (() => {
      const g = {}; AGE_GROUPS.forEach(a => g[a] = 0);
      (rules.児童 || []).forEach(c => { if (g[c.区分] !== undefined) g[c.区分] += Number(c.人数) || 0; });
      const kids = AGE_GROUPS.reduce((a, k) => a + g[k], 0);
      if (!kids || !anyAssigned) return null;
      let x = 0; AGE_GROUPS.forEach(a => { x += rdown1(g[a] / (Number(rules.割る数[a]) || 1)); });
      const need = Math.round(x + 1);
      let h = 0, k = 0; const m = [];
      staff.forEach(st => { const f = (staffSum[st.id] || {}).fte; if (!f) return; const c = category(st); if (c === 'H') h += f; else if (c === 'M') m.push(f); else if (c === 'K') k += f; });
      const mm = m.length ? Math.min(1, Math.max(...m)) : 0;
      const hEff = h + mm, target = Number(rules.保育士割合) || 50;
      const ratio = need ? Math.floor(hEff / need * 1000) / 10 : 0;
      return { kids, need, hFte: Math.round(hEff * 100) / 100, kFte: Math.round(k * 100) / 100, ratio, target, ok: ratio >= target && hEff + k >= need };
    })();
    if (monthly && !monthly.ok) {
      if (monthly.hFte + monthly.kFte < monthly.need) issues.unshift({ level: 'error', msg: `月の保育従事者が足りません：常勤換算 ${(monthly.hFte + monthly.kFte).toFixed(2)}人（必要 ${monthly.need}人・在籍${monthly.kids}人から計算）` });
      if (monthly.ratio < monthly.target) issues.unshift({ level: 'error', msg: `月の保育士比率が${monthly.ratio}%です（申請区分 ${monthly.target}%）：保育士の常勤換算 ${monthly.hFte.toFixed(2)}人 ÷ 必要な保育従事者 ${monthly.need}人` });
    }
    return { rules, days, slots, staffSum, daySum, cellFlags, issues, monthly };
  }

  // ---------- 休憩の割り当て ----------
  function planBreaks(rules, workers, counts) {
    const len = Number(rules.休憩.長さ) || 60;
    const ex = Number(rules.休憩.除外) || 0;
    const thr = (Number(rules.休憩.対象時間) || 6) * 60;
    const nSlots = Math.ceil(len / 30);
    const idx = {}; counts.forEach((c, i) => idx[c.t] = i);
    const cur = counts.map(c => Object.assign({}, c.c));
    const targets = workers.filter(w => w.info.end - w.info.start > thr).map(w => {
      const from = w.info.start + ex, to = w.info.end - ex - nSlots * 30;
      return { w, from, to, width: to - from };
    }).sort((a, b) => a.width - b.width);
    const assigned = [], failed = [];
    targets.forEach(tg => {
      let best = null;
      for (let b = Math.ceil(tg.from / 30) * 30; b <= tg.to; b += 30) {
        let ok = true, score = 99;
        for (let k = 0; k < nSlots; k++) {
          const i = idx[b + k * 30];
          if (i === undefined) continue; // 開所時間の外
          const c = Object.assign({}, cur[i]);
          if (tg.w.cat) c[tg.w.cat]--;
          const chk = slotCheck(c, counts[i].need);
          if (!chk.ok) { ok = false; break; }
          score = Math.min(score, chk.slack);
        }
        if (ok && (!best || score > best.score)) best = { b, score };
      }
      if (best) {
        for (let k = 0; k < nSlots; k++) { const i = idx[best.b + k * 30]; if (i !== undefined && tg.w.cat) cur[i][tg.w.cat]--; }
        assigned.push({ sid: tg.w.st.id, name: tg.w.st.職員名, from: best.b, to: best.b + nSlots * 30 });
      } else {
        failed.push({ st: tg.w.st, from: tg.from, to: tg.to + nSlots * 30 });
      }
    });
    assigned.sort((a, b) => a.from - b.from);
    return { assigned, failed };
  }

  // ============================================================
  //  自動作成
  //  mode: 'fill' … 入っているセルは残して空欄だけ埋める
  //        'all'  … 全部作り直す（希望・固定休・休園日は反映）
  // ============================================================
  function generate(ctx, mode) {
    const { rules, patMap, days, slots } = prepare(ctx);
    // 自動作成しないクラス（給食室など）の職員は、入っているセルをそのまま残す
    const skipped = ctx.staff.filter(st => clsMatch(rules.自動作成しないクラス, st.担当クラス) || isDirector(rules.自動作成しないクラス, st));
    const staff = ctx.staff.filter(st => !skipped.includes(st));
    const rq = resolveWishes(ctx.requests || {}, rules, days);
    const out = {};
    staff.forEach(st => out[st.id] = mode === 'fill' ? clone((ctx.shifts || {})[st.id] || {}) : {});

    const symOf = type => (ctx.patterns.find(p => p.種別 === type) || {}).記号;
    const S_OFF = symOf('公休') || '休', S_REQ = symOf('希望休') || '×', S_PAID = symOf('有給') || '有';
    const S_SP = (ctx.patterns.find(p => p.記号 === '夏季') || ctx.patterns.find(p => p.記号 === '夏') || {}).記号 || symOf('特別休暇') || '夏季';
    const isEmpty = (sid, ds) => !out[sid][ds] || !out[sid][ds].記号;
    const set = (sid, ds, sym) => { out[sid][ds] = { 記号: sym, 調整: '' }; };
    const kindAt = (sid, ds) => cellInfo(out[sid][ds], patMap).kind;

    // (a) 希望・休園日・固定休
    staff.forEach(st => {
      const c = condOf(ctx, st.id);
      days.forEach(day => {
        if (!isEmpty(st.id, day.ds)) return;
        const req = (rq[st.id] || {})[day.ds];
        if (req && req.種別 === '休み希望') set(st.id, day.ds, S_REQ);
        else if (req && req.種別 === '有給希望') set(st.id, day.ds, S_PAID);
        else if (req && req.種別 === '夏季休暇希望') set(st.id, day.ds, S_SP);
        else if (!day.open) set(st.id, day.ds, S_OFF);
        else if ((c.固定休 || []).includes(day.wd)) set(st.id, day.ds, S_OFF);
      });
    });

    // 日ごとのピーク必要数
    const peak = {};
    days.forEach(day => {
      let m = 0; if (day.open) day.slots.forEach(t => { m = Math.max(m, needAt(rules, t, day.sat).need); });
      peak[day.ds] = m;
    });
    const avail = ds => staff.filter(st => category(st) && (isEmpty(st.id, ds) || kindAt(st.id, ds) === 'work')).length;
    const availH = ds => staff.filter(st => category(st) === 'H' && (isEmpty(st.id, ds) || kindAt(st.id, ds) === 'work')).length;

    // (b) 公休を割り振る
    const autoOff = {}; staff.forEach(st => autoOff[st.id] = {});
    const extra = {};
    staff.forEach(st => {
      const off = days.filter(day => isHoliday(kindAt(st.id, day.ds))).length;
      extra[st.id] = offTarget(ctx, st.id, days) - off;
    });
    const dayScore = (st, day) => {
      const cat = category(st);
      let s = 0;
      if (cat) s += (avail(day.ds) - peak[day.ds] - 2) * 1.0;   // 早番・遅番の分も残す
      if (cat === 'H') s += (availH(day.ds) - Math.ceil(peak[day.ds] / 2) - 1) * 1.0;
      if (day.sat) {
        s += 1.5;
        // 土曜出勤の気持ち：OKの人は土曜に休みを入れにくく、なるべく休みたい人は入れやすく
        const pref = condOf(ctx, st.id).土曜出勤;
        if (pref === '多め') s -= 6;
        if (pref === '少なめ') s += 4;
      }
      // 細かいルール「同時に休まない」：仲間がすでに休みの日は避ける
      activeRules(rules, '同時に休まない').forEach(r => {
        const ids = r.職員 || []; if (!ids.includes(st.id)) return;
        const max = r.人数 === '' || r.人数 == null ? 1 : Number(r.人数);
        const offs = ids.filter(id => id !== st.id && isOffLike(kindAt(id, day.ds))).length;
        if (offs >= max) s -= r.レベル === '注意' ? 5 : 50;
      });
      // 同じクラス（合同クラスを含む）の人がすでに休みの日は避ける
      if (rules.同じクラスで同じ番を避ける !== false && !st.数えない) {
        const k = clsGroupKey(rules, st.担当クラス);
        if (k) s -= staff.filter(o => o.id !== st.id && !o.数えない && clsGroupKey(rules, o.担当クラス) === k && isOffLike(kindAt(o.id, day.ds))).length * 6;
      }
      // 平日の休みをまんべんなく：すでに休み（希望休・有給も）の人が多い平日は避ける。配置に数えない加算の人も同じ（その日の人手が減るので）
      if (!day.sat && rules.休みを平日にならす !== false && !st.数えない) s -= staff.filter(o => o.id !== st.id && !o.数えない && isOffLike(kindAt(o.id, day.ds))).length * (cat ? 1.5 : 3);
      // 土曜の休みをまんべんなく：すでに土曜休みが多い人ほど、土曜に休みを入れにくく
      if (day.sat) s -= days.filter(d => d.sat && d.open && d.ds !== day.ds && isOffLike(kindAt(st.id, d.ds))).length * 3;
      // 細かいルール「休みにしない日」
      activeRules(rules, '休みにしない日').forEach(r => {
        if (r.職員 && r.職員.length && !r.職員.includes(st.id)) return;
        if (noOffDayMatch(rules, r, day, days)) s -= r.レベル === '注意' ? 20 : 200;
      });
      // 長い連勤を分ける日を優先
      s += runAround(st.id, day) * 0.4;
      // 番の希望・時間の希望がある日（働きたい日）は、なるべく休みにしない
      const wr = (rq[st.id] || {})[day.ds];
      if (wr && (wr.種別 === '番希望' || wr.種別 === '時間希望')) s -= 100;
      return s;
    };
    const runAround = (sid, day) => {
      const i = day.d - 1;
      let l = 0, r = 0;
      for (let k = i - 1; k >= 0 && !isOffLike(kindAt(sid, days[k].ds)); k--) l++;
      for (let k = i + 1; k < days.length && !isOffLike(kindAt(sid, days[k].ds)); k++) r++;
      return Math.min(l, r);
    };
    const isOffLike = k => isHoliday(k) || k === 'paid' || k === 'special';
    const limitOf = sid => Number(condOf(ctx, sid).連勤上限) || Number(rules.連勤上限) || 99;

    // 連勤の負担を減らしたい人：長い連勤から順に、公休で区切る（決めた日数以上の連勤をなるべく作らない）
    staff.forEach(st => {
      const soft = Number(condOf(ctx, st.id).連勤配慮) || 0;
      if (!soft) return;
      let guard = 0;
      while (extra[st.id] > 0 && guard++ < 40) {
        let run = [], longest = [];
        days.forEach(day => {
          if (isOffLike(kindAt(st.id, day.ds)) || !day.open) { run = []; return; }
          run.push(day); if (run.length > longest.length) longest = run.slice();
        });
        if (longest.length < soft) break;
        const cand = longest.filter(day => isEmpty(st.id, day.ds) && day.open);
        if (!cand.length) break;
        cand.sort((a, b) => (dayScore(st, b) + runAround(st.id, b) * 2) - (dayScore(st, a) + runAround(st.id, a) * 2));
        set(st.id, cand[0].ds, S_OFF); autoOff[st.id][cand[0].ds] = true; extra[st.id]--;
      }
    });
    // 連勤上限を超える並びを先に切る
    staff.forEach(st => {
      let guard = 0;
      while (extra[st.id] > 0 && guard++ < 40) {
        let run = [], found = null;
        for (const day of days) {
          const k = kindAt(st.id, day.ds);
          if (isOffLike(k)) { run = []; continue; }
          run.push(day);
          if (run.length > limitOf(st.id)) { found = run.slice(); break; }
        }
        if (!found) break;
        const cand = found.filter(day => isEmpty(st.id, day.ds) && day.open);
        if (!cand.length) break;
        const w = Number(condOf(ctx, st.id).連勤配慮) ? 2 : 0;   // 連勤を少なめにしたい人は、連勤の真ん中で区切る
        cand.sort((a, b) => (dayScore(st, b) + runAround(st.id, b) * w) - (dayScore(st, a) + runAround(st.id, a) * w));
        set(st.id, cand[0].ds, S_OFF); autoOff[st.id][cand[0].ds] = true; extra[st.id]--;
      }
    });
    // 残りの公休を、余裕のある日に1日ずつ順番に
    let progress = true;
    while (progress) {
      progress = false;
      staff.forEach(st => {
        if (extra[st.id] <= 0) return;
        const cand = days.filter(day => day.open && isEmpty(st.id, day.ds));
        if (!cand.length) return;
        cand.sort((a, b) => dayScore(st, b) - dayScore(st, a));
        set(st.id, cand[0].ds, S_OFF); autoOff[st.id][cand[0].ds] = true; extra[st.id]--; progress = true;
      });
    }

    // (c) 日ごとに番を割り当てる
    const cnt = {};
    staff.forEach(st => { cnt[st.id] = { early: 0, late: 0, pat: {} }; });
    const earlySym = String(rules.早番.番);
    const lateSymOf = day => String(day.sat ? rules.遅番.土曜 : rules.遅番.平日);
    const count = (sid, sym, day, sign) => {
      const p = patMap[sym]; if (!p || p.種別 !== '勤務') return;
      const c = cnt[sid];
      c.pat[sym] = (c.pat[sym] || 0) + sign;
      if (sym === earlySym) c.early += sign;
      if (p.遅番フラグ === '1' || sym === lateSymOf(day)) c.late += sign;
    };
    // 番を割り当てる前の状態（希望・休み・入力済みのセル）。ここにあるセルは動かさない
    const base = {};
    staff.forEach(st => {
      base[st.id] = clone(out[st.id]);
      days.forEach(day => { const c = out[st.id][day.ds]; if (c && c.記号) count(st.id, c.記号, day, +1); });
    });
    const noUse = (rules.使わない番 || []).map(String);
    const lateNG = rules.遅番の翌日早番NG !== false;
    const isLateSym = (sym, day) => { const p = patMap[sym]; return !!p && (p.遅番フラグ === '1' || String(sym) === lateSymOf(day)); };
    const symAt = (sid, i) => (i >= 0 && i < days.length) ? (out[sid][days[i].ds] || {}).記号 : null;
    // 細かいルール（同じ番の連続・曜日の番・番の優先）から、その番を入れてよいか・どれだけ避けたいか
    const R_RUN = activeRules(rules, '同じ番の連続'), R_WD = activeRules(rules, '曜日の番'), R_PRI = activeRules(rules, '番の優先');
    const customCost = (st, sym, day) => {
      let block = false, cost = 0; sym = String(sym);
      R_RUN.forEach(r => {
        if (String(r.番) !== sym || (r.職員 && r.職員.length && !r.職員.includes(st.id))) return;
        let n = 1;
        for (let i = day.d - 2; i >= 0 && String(symAt(st.id, i)) === sym; i--) n++;
        for (let i = day.d; i < days.length && String(symAt(st.id, i)) === sym; i++) n++;
        if (n > (Number(r.日数) || 2)) { if (r.レベル === '注意') cost += 3; else block = true; }
      });
      R_WD.forEach(r => {
        if (!(r.職員 || []).includes(st.id) || !(r.曜日 || []).includes(day.wd)) return;
        if (String(r.番) !== sym) cost += r.レベル === '注意' ? 4 : 20;
      });
      R_PRI.forEach(r => { if (String(r.後) === sym && patMap[r.先]) cost += 1; });
      return { block, cost };
    };
    const cc = (st, sym, day) => customCost(st, sym, day).cost;
    // 早番・遅番がもう決めた人数いるか（配置に数える人だけ）
    const wantOf = (sym, day) => sym === earlySym ? Number(rules.早番.人数) : sym === lateSymOf(day) ? Number(rules.遅番.人数) : null;
    const fullSym = (sym, day) => { const w = wantOf(sym, day); return w != null && staff.filter(s => category(s) && (out[s.id][day.ds] || {}).記号 === sym).length >= w; };
    const okFor = (st, p, day) => {
      if (!allowedPatterns(ctx, st.id, ctx.patterns).some(x => x.記号 === p.記号)) return false;
      // 自動作成で使わない番（個人条件の「入れる番」で選んでいる人は入れてよい）
      if (noUse.includes(String(p.記号)) && !(condOf(ctx, st.id).入れる番 || []).includes(p.記号)) return false;
      // その日の遅番（平日8番・土曜7番など）がある日は、ほかの遅番の印がある番を入れない（平日に7番を入れない）
      if (rules.ほかの遅番なし !== false && p.遅番フラグ === '1' && String(p.記号) !== lateSymOf(day) && patMap[lateSymOf(day)]
        && !(condOf(ctx, st.id).入れる番 || []).includes(p.記号)) return false;
      // 遅番の次の日に早番を入れない（前の日が遅番なら早番にしない・次の日が早番なら遅番にしない）
      if (lateNG && !st.数えない) {
        if (p.記号 === earlySym && day.d >= 2) { const s = symAt(st.id, day.d - 2); if (s && isLateSym(s, days[day.d - 2])) return false; }
        if (isLateSym(p.記号, day) && symAt(st.id, day.d) === earlySym) return false;
        // 次の日に早番の希望（番希望）がある人は、まだ次の日が決まっていなくても遅番にしない
        if (isLateSym(p.記号, day) && day.d < days.length) { const nr = (rq[st.id] || {})[days[day.d].ds]; if (nr && nr.種別 === '番希望' && String(nr.値) === String(earlySym)) return false; }
      }
      if (customCost(st, p.記号, day).block) return false;   // 細かいルール「同じ番の連続」（必ず守る）
      const req = (rq[st.id] || {})[day.ds];
      return fitsTimeReq(cellInfo({ 記号: p.記号 }, patMap), req);
    };
    // 同じ担当クラスで、その日すでに同じ番の人数（数えない人・クラスなしは見ない）
    const sameClsOn = rules.同じクラスで同じ番を避ける !== false;
    const clsKey = st => clsGroupKey(rules, st.担当クラス);
    const sameCls = (st, sym, day) => {
      if (!sameClsOn || st.数えない || !clsKey(st)) return 0;
      return staff.filter(o => o.id !== st.id && !o.数えない && clsKey(o) === clsKey(st) && (out[o.id][day.ds] || {}).記号 === sym).length;
    };
    const eInfo = patMap[earlySym] ? cellInfo({ 記号: earlySym }, patMap) : null;
    // 休みの前日・次の日（設定がオンのときだけ）
    const ba = rules.休みの前後 || {};
    const baOf = day => ba[day.sat ? '土曜' : '平日'] || ba;   // 以前の形（平日・土曜共通）にも対応
    let prefOn = true;
    //  日曜・祝日（休園日）は数えない。開園日の「×・休・有・夏季」だけ
    const preOff = (st, day) => prefOn && !!baOf(day).前日早く && day.d < days.length && days[day.d].open && isOffLike(kindAt(st.id, days[day.d].ds));
    const postOff = (st, day) => prefOn && !!baOf(day).翌日遅く && day.d >= 2 && days[day.d - 2].open && isOffLike(kindAt(st.id, days[day.d - 2].ds));
    // 早い番・遅い番からどれだけ離れているか（時間）。休みの前日は早く、次の日は遅く
    const workPats = ctx.patterns.filter(p => p.種別 === '勤務').map(p => cellInfo({ 記号: p.記号 }, patMap)).filter(i => i.start != null);
    const minStart = workPats.length ? Math.min(...workPats.map(i => i.start)) : 0;
    const maxEnd = workPats.length ? Math.max(...workPats.map(i => i.end)) : 0;
    const prefCost = (st, info, day) => (preOff(st, day) ? (info.start - minStart) / 60 : 0) + (postOff(st, day) ? (maxEnd - info.end) / 60 : 0);
    // 番の組み方（優先順）
    // 番の組み方に入れる人：配置に数える人。「組み方を優先」のときは、決めた加算の人（配置に数えない）も入れる
    const comboAdd = rules.組み方を優先 ? (rules.組み方に入れる加算 || []) : [];
    const comboable = st => !!category(st) || (!st.数えない && comboAdd.length > 0 && ((((ctx.conds || {})[st.id] || {}).加算) || []).some(k => comboAdd.includes(k)));
    const comboFor = day => (rules.番の組み方 || [])
      .map((x, i) => Object.assign({ i }, x))
      .filter(x => x.番 && patMap[x.番] && Number(x.人数) > 0 && (!x.曜日 || x.曜日 === '毎日' || (x.曜日 === '土曜') === !!day.sat))
      .sort((a, b) => (Number(a.優先) || 1) - (Number(b.優先) || 1) || a.i - b.i);
    const middleSet = (st, day) => {
      const lateSym = lateSymOf(day);
      const lInfo = patMap[lateSym] ? cellInfo({ 記号: lateSym }, patMap) : null;
      const all = allowedPatterns(ctx, st.id, ctx.patterns).filter(p => okFor(st, p, day));
      const mid = all.filter(p => {
        const i = cellInfo({ 記号: p.記号 }, patMap);
        if (p.記号 === earlySym || p.記号 === lateSym) return false;
        if (eInfo && i.start < eInfo.start) return false;
        if (lInfo && i.end > lInfo.end) return false;
        return true;
      });
      // 早番・遅番以外に入れる番がない人も、早番・遅番が人数分そろっていたら入れない（3人にしない）
      const rest = all.filter(p => !category(st) || !fullSym(p.記号, day));
      return { all: rest, mid: mid.length ? mid : rest };
    };

    // その日の配置のよしあし（大きいほど悪い。50以上＝配置基準などのエラーあり）
    function dayBad(day, withBreaks = true) {
      const km = kidsMinusDay(ctx, staff, day, (sid, ds) => out[sid][ds], patMap);
      const counts = day.slots.map(t => ({ t, need: needAt(rules, t, day.sat, km(t)).need, c: { H: 0, M: 0, K: 0 } }));
      const ws = [];
      staff.forEach(st => {
        const info = cellInfo(out[st.id][day.ds], patMap);
        if (info.kind !== 'work' || info.start == null) return;
        const cat = category(st);
        ws.push({ st, info, cat });
        counts.forEach(x => { if (info.start <= x.t && info.end >= x.t + 30) { x.c.all = (x.c.all || 0) + 1; if (cat) x.c[cat]++; } });
      });
      let b = 0;
      counts.forEach(x => {
        if (!x.need) return;
        const chk = slotCheck(x.c, x.need);
        if (!chk.ok) b += 100 + (x.need - (x.c.H + x.c.K + Math.min(x.c.M, 1))) * 20;
        else b -= Math.min(chk.slack, 2) * 0.01;   // 余裕があるほど少しよい（エラーを打ち消さない大きさ）
      });
      const early = ws.filter(w => w.info.pat && w.info.pat.記号 === earlySym);
      if (early.length < Number(rules.早番.人数)) b += 100;
      if (!early.some(w => w.cat === 'H')) b += 100;
      if (ws.length) {
        const maxEnd = Math.max(...ws.map(w => w.info.end));
        const last = ws.filter(w => w.info.end === maxEnd);
        if (last.length < Number(rules.遅番.人数)) b += 100;
        if (!last.some(w => w.cat === 'H')) b += 100;
      }
      dayRuleProblems(rules, day, ws, counts, id => offLike(kindAt(id, day.ds))).forEach(p => { b += p.level === 'error' ? 100 : 3; });
      ws.forEach(w => { b += prefCost(w.st, w.info, day) * 0.3; });   // 休みの前後の番（できれば）
      ws.forEach(w => { if (w.info.pat) b += cc(w.st, w.info.pat.記号, day); });   // 細かいルール（できれば）
      if (sameClsOn) ws.forEach((w, i) => ws.slice(i + 1).forEach(v => { if (!w.st.数えない && !v.st.数えない && clsKey(w.st) && clsKey(w.st) === clsKey(v.st) && w.info.pat && v.info.pat && w.info.pat.記号 === v.info.pat.記号) b += 2; }));   // 同じクラスで同じ番（できれば）
      if (withBreaks && rules.休憩を判定する && b < 50) b += planBreaks(rules, ws, counts).failed.length * 100;
      return b;
    }

    // 休みの前後の希望を入れて組み、配置基準などのエラーが出る日は希望なしで組み直して、よいほうを使う
    function assignDay(day, quick) {
      prefOn = true;
      assignDayCore(day, quick);
      if (quick || !(baOf(day).前日早く || baOf(day).翌日遅く) || !day.open) return;
      const b1 = dayBad(day);
      if (b1 < 50) return;
      const snap = {}; staff.forEach(st => { snap[st.id] = out[st.id][day.ds] ? clone(out[st.id][day.ds]) : null; });
      const sc = clone(cnt);
      prefOn = false;
      assignDayCore(day, quick);
      const b2 = dayBad(day);
      prefOn = true;
      if (b2 >= b1 - 1) {
        staff.forEach(st => { if (snap[st.id]) out[st.id][day.ds] = snap[st.id]; else delete out[st.id][day.ds]; });
        Object.keys(sc).forEach(k => cnt[k] = sc[k]);
      }
    }
    function assignDayCore(day, quick) {
      if (!day.open) return;
      const lateSym = lateSymOf(day);
      // 自動で入れた番を消して、割り当て前に戻す
      staff.forEach(st => {
        const cur = out[st.id][day.ds], b = base[st.id][day.ds];
        if (cur && cur.記号) count(st.id, cur.記号, day, -1);
        if (b && b.記号) { out[st.id][day.ds] = clone(b); count(st.id, b.記号, day, +1); }
        else delete out[st.id][day.ds];
      });
      const km0 = kidsMinusDay(ctx, staff, day, (sid, ds) => out[sid][ds], patMap);
      const counts = day.slots.map(t => ({ t, need: needAt(rules, t, day.sat, km0(t)).need, c: { H: 0, M: 0, K: 0 } }));
      const addCover = (st, info) => {
        const cat = category(st); if (!cat || info.start == null) return;
        counts.forEach(x => { if (info.start <= x.t && info.end >= x.t + 30) x.c[cat]++; });
      };
      staff.forEach(st => { const info = cellInfo(out[st.id][day.ds], patMap); if (info.kind === 'work') addCover(st, info); });
      const free = staff.filter(st => isEmpty(st.id, day.ds));
      const assign = (st, p) => {
        set(st.id, day.ds, p.記号); count(st.id, p.記号, day, +1);
        addCover(st, cellInfo({ 記号: p.記号 }, patMap));
        free.splice(free.indexOf(st), 1);
      };
      // 決まった番しか入れない人・番の希望がある人
      free.slice().forEach(st => {
        const req = (rq[st.id] || {})[day.ds];
        if (req && req.種別 === '番希望' && patMap[req.値] && okFor(st, patMap[req.値], day)) { assign(st, patMap[req.値]); return; }
        // 細かいルール「曜日の番」（○○さんは月・火は5番）
        const wr = R_WD.find(r => (r.職員 || []).includes(st.id) && (r.曜日 || []).includes(day.wd) && patMap[r.番]);
        if (wr && !(req && req.種別 === '時間希望') && okFor(st, patMap[wr.番], day)) { assign(st, patMap[wr.番]); return; }
        const al = allowedPatterns(ctx, st.id, ctx.patterns).filter(p => okFor(st, p, day));
        if (al.length === 1) assign(st, al[0]);
      });
      // 早番・最終の番（人数分、保育士を最低1名。回数が偏らないように）
      const fillShift = (sym, key) => {
        const p = patMap[sym]; if (!p) return;
        const want = Number(key === 'early' ? rules.早番.人数 : rules.遅番.人数);
        const have = staff.filter(st => (out[st.id][day.ds] || {}).記号 === sym);
        let need = want - have.length;
        let hasH = have.some(st => category(st) === 'H');
        while (need > 0) {
          let cand = free.filter(st => okFor(st, p, day) && category(st));
          if (!hasH) { const h = cand.filter(st => category(st) === 'H'); if (h.length) cand = h; }
          if (!cand.length) break;
          // 早番は休みの前日の人を先に・休みの次の日の人を後に（遅番は逆）
          const pref = st => key === 'early' ? (preOff(st, day) ? 0 : postOff(st, day) ? 2 : 1) : (postOff(st, day) ? 0 : preOff(st, day) ? 2 : 1);
          cand.sort((a, b) => pref(a) - pref(b) || cc(a, sym, day) - cc(b, sym, day) || sameCls(a, sym, day) - sameCls(b, sym, day) || cnt[a.id][key] - cnt[b.id][key] || (cnt[a.id].pat[sym] || 0) - (cnt[b.id].pat[sym] || 0));
          const st = cand[0];
          assign(st, p); if (category(st) === 'H') hasH = true; need--;
        }
      };
      fillShift(earlySym, 'early');
      fillShift(lateSym, 'late');
      const mids = [], comboIds = new Set();
      // 番の組み方：優先順に、決めた人数を入れる（人が足りなければ優先の低いものから入らない）
      const comboSum = {};   // 同じ番が何回出てきても足し算する（第1優先 3番1人＋第3優先 3番1人＝3番2人）
      comboFor(day).forEach(x => {
        const p = patMap[x.番];
        comboSum[x.番] = (comboSum[x.番] || 0) + Number(x.人数);
        let need = comboSum[x.番] - staff.filter(st => comboable(st) && (out[st.id][day.ds] || {}).記号 === x.番).length;   // 配置に数えない人（事務室など）の番は数えない
        const info = cellInfo({ 記号: x.番 }, patMap);
        while (need > 0) {
          const cand = free.filter(st => comboable(st) && okFor(st, p, day));
          if (!cand.length) break;
          const cost = st => prefCost(st, info, day) * 3 + sameCls(st, x.番, day) * 2 + cc(st, x.番, day) * 2 + (cnt[st.id].pat[x.番] || 0) * 0.5 + (category(st) === 'H' ? 0 : 0.1);
          cand.sort((a, b) => cost(a) - cost(b));
          const st = cand[0];
          assign(st, p); mids.push(st); comboIds.add(st.id); need--;
        }
      });
      // 残りの人：足りない時間帯・休憩で抜ける時間帯を埋める番
      const order = free.slice().sort((a, b) => (category(a) === 'H' ? 0 : 1) - (category(b) === 'H' ? 0 : 1));
      order.forEach(st => {
        const cands = middleSet(st, day).mid;
        if (!cands.length) return;
        const cat = category(st);
        let best = null;
        cands.forEach(p => {
          const info = cellInfo({ 記号: p.記号 }, patMap);
          let sc = 0;
          counts.forEach(x => {
            if (!(info.start <= x.t && info.end >= x.t + 30) || !x.need) return;
            const chk = slotCheck(x.c, x.need);
            if (!cat) { sc += 0.05; return; }
            if (!chk.ok) sc += 10;
            else sc += 1 / (1 + Math.max(0, chk.slack));
          });
          sc -= (cnt[st.id].pat[p.記号] || 0) * 0.3;
          sc -= prefCost(st, info, day) * 1.5;
          sc -= sameCls(st, p.記号, day) * 3;   // 同じクラスの人と同じ番は避ける
          sc -= cc(st, p.記号, day) * 3;        // 細かいルール（曜日の番・番の優先など）
          if (!best || sc > best.sc) best = { p, sc };
        });
        assign(st, best.p);
        if (cat) mids.push(st);
      });
      if (quick) return;

      // 仕上げ：配置基準・早番遅番・休憩の問題が減るように番を入れ替える
      let cur = dayBad(day);
      for (let iter = 0; iter < 30 && cur > -1e9; iter++) {
        let best = null;
        mids.forEach(st => {
          if (rules.組み方を優先 && comboIds.has(st.id)) return;   // 「番の組み方を配置基準より優先」：組み方で入れた人は動かさない
          const from = out[st.id][day.ds].記号;
          const ms = middleSet(st, day);
          ms.all.forEach(p => {
            if (p.記号 === from) return;
            if (category(st) && fullSym(p.記号, day)) return;   // 早番・遅番を決めた人数より多くしない
            // 番の組み方で入れた人は、エラーが減るときだけ動かす
            const isMid = ms.mid.includes(p) && !comboIds.has(st.id);
            set(st.id, day.ds, p.記号);
            const b = dayBad(day);
            set(st.id, day.ds, from);
            // 早番・遅番への入れ替えは、エラーが減るときだけ
            const gain = cur - b;
            if (gain > 1e-9 && (isMid || gain >= 50) && (!best || b < best.b)) best = { st, sym: p.記号, from, b };
          });
        });
        if (!best) break;
        set(best.st.id, day.ds, best.sym); count(best.st.id, best.from, day, -1); count(best.st.id, best.sym, day, +1);
        cur = best.b;
      }
    }
    days.forEach(day => assignDay(day));

    // (d) まだ配置基準などのエラーがある日は、自動で入れた公休を余裕のある日と入れ替える
    const openDays = days.filter(d => d.open);
    const bad = {};
    const moved = new Set();   // 休みを動かした日の前日・次の日（あとで番を組み直す）
    openDays.forEach(d => bad[d.ds] = dayBad(d));
    const maxRun = sid => {
      let run = 0, m = 0;
      days.forEach(day => { const k = kindAt(sid, day.ds); if (k === 'work' || k === 'half' || k === 'empty' && day.open) { run++; m = Math.max(m, run); } else run = 0; });
      return m;
    };
    const snapDays = ds => { const s = {}; staff.forEach(st => { s[st.id] = { o: out[st.id][ds] ? clone(out[st.id][ds]) : null, b: base[st.id][ds] ? clone(base[st.id][ds]) : null }; }); return s; };
    const restoreDays = (ds, s) => staff.forEach(st => {
      if (s[st.id].o) out[st.id][ds] = s[st.id].o; else delete out[st.id][ds];
      if (s[st.id].b) base[st.id][ds] = s[st.id].b; else delete base[st.id][ds];
    });
    for (let iter = 0; iter < 40; iter++) {
      const worst = openDays.filter(d => bad[d.ds] >= 50).sort((a, b) => bad[b.ds] - bad[a.ds]);
      if (!worst.length) break;
      let best = null;
      for (const D of worst.slice(0, 3)) {
        const donors = openDays.filter(E => E.ds !== D.ds && bad[E.ds] < 50).sort((a, b) => bad[a.ds] - bad[b.ds]).slice(0, 10);
        const offStaff = staff.filter(st => category(st) && autoOff[st.id][D.ds]);
        for (const st of offStaff) {
          // 連勤を少なめにしたい人は、今より長い連勤を作らない
          const runBefore = Number(condOf(ctx, st.id).連勤配慮) ? maxRun(st.id) : Math.max(maxRun(st.id), limitOf(st.id));
          for (const E of donors) {
            if (base[st.id][E.ds] || kindAt(st.id, E.ds) !== 'work') continue;
            const sD = snapDays(D.ds), sE = snapDays(E.ds), sc = clone(cnt);
            delete base[st.id][D.ds]; base[st.id][E.ds] = { 記号: S_OFF, 調整: '' };
            assignDay(D, true); assignDay(E, true);
            if (maxRun(st.id) <= runBefore) {
              const nd = dayBad(D), ne = dayBad(E);
              const gain = bad[D.ds] + bad[E.ds] - nd - ne;
              if (ne < 50 && gain > 50 && (!best || gain > best.gain)) best = { st, D, E, gain };
            }
            restoreDays(D.ds, sD); restoreDays(E.ds, sE);
            Object.keys(sc).forEach(k => cnt[k] = sc[k]);
          }
        }
      }
      if (!best) break;
      const { st, D, E } = best;
      delete base[st.id][D.ds]; base[st.id][E.ds] = { 記号: S_OFF, 調整: '' };
      delete autoOff[st.id][D.ds]; autoOff[st.id][E.ds] = true;
      assignDay(D); assignDay(E);
      bad[D.ds] = dayBad(D); bad[E.ds] = dayBad(E);
      [D, E].forEach(X => [X.d - 2, X.d].forEach(i => { if (days[i] && days[i].open) moved.add(i); }));
    }
    // 休みを動かすと、その前日・次の日が「休みの前日・次の日」に変わる。その日の番を組み直して、悪くならなければ使う
    [...moved].sort((a, b) => a - b).forEach(i => {
      const day = days[i];
      if (!(baOf(day).前日早く || baOf(day).翌日遅く)) return;
      const snap = {}; staff.forEach(st => { snap[st.id] = out[st.id][day.ds] ? clone(out[st.id][day.ds]) : null; });
      const sc = clone(cnt), b0 = dayBad(day);
      assignDay(day);
      if (dayBad(day) > b0 + 1e-9) {
        staff.forEach(st => { if (snap[st.id]) out[st.id][day.ds] = snap[st.id]; else delete out[st.id][day.ds]; });
        Object.keys(sc).forEach(k => cnt[k] = sc[k]);
      }
    });
    // 半休の希望：入った番を「半5」（午前半休＝後半だけ勤務）・「1半」（午後半休＝前半だけ勤務）にする
    staff.forEach(st => days.forEach(day => {
      const req = (rq[st.id] || {})[day.ds];
      if (!req || (req.種別 !== '午前半休希望' && req.種別 !== '午後半休希望')) return;
      const c = out[st.id][day.ds];
      if (!c || !patMap[c.記号] || patMap[c.記号].種別 !== '勤務') return;
      out[st.id][day.ds] = { 記号: req.種別 === '午前半休希望' ? '半' + c.記号 : c.記号 + '半', 調整: '' };
    }));
    skipped.forEach(st => { out[st.id] = clone((ctx.shifts || {})[st.id] || {}); });
    return out;
  }

  return {
    DEFAULT_RULES, DEFAULT_PATTERNS, AGE_GROUPS,
    mergeRules, evaluate, generate, cellInfo, needAt, enrollBy, toMin, fromMin, category, parseTimeReq, hhmm, stayFromRecords,
  };
})();
if (typeof module !== 'undefined') module.exports = ShiftRules;
