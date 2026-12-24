// ============================================================
//  シフト表（作成者）
//  ・職員×日付のシフト表（Excelの勤務表と同じ並び）
//  ・右側：職員ごとの集計 ／ 下側：日ごとの集計・配置判定
//  ・自動作成、条件チェック（警告）、日の詳細（30分ごと）
//  ・シフト作成ルール／個人条件の設定
// ============================================================

const SH = {
  month: '', data: null, cells: {}, req: {}, ev: null,
  sel: null, dirty: false, busy: false, showIssues: false,
  kind: '',          // 予定＝職員に発表したシフト ／ 実績＝月が終わってからの実際のシフト ／ 空＝自動（公開した月は実績、ほかは予定）
  plan: {}, hasActual: false,
};
const WD_S = ['日', '月', '火', '水', '木', '金', '土'];

// ---------- 読み込み ----------
// シフト表で選べる月：希望受付を始めた月（準備中でない月）。年度（4月〜3月）ごとに並べ、‹ › で年度を切りかえる
function startedMonths() { return S.boot.months.filter(m => m.状態 !== '準備中').sort((a, b) => a.年月 < b.年月 ? -1 : 1); }
function shiftMonths() { return startedMonths().filter(m => fyOf(m.年月) === SH.fy); }
function shiftFYs() { return [...new Set(startedMonths().map(m => fyOf(m.年月)))].sort(); }
function shiftPickFY(fy) {
  const l = startedMonths().filter(m => fyOf(m.年月) === fy); if (!l.length) return;
  if (SH.dirty && !confirm('保存していない変更があります。月を切り替えますか？')) return;
  SH.dirty = false; SH.fy = fy; SH.month = l[l.length - 1].年月; SH.kind = ''; loadShift();
}
function shiftMonthBarHTML() {
  const fys = shiftFYs(), i = fys.indexOf(SH.fy);
  const chips = shiftMonths().map(m => `<button class="chip ${m.年月 === SH.month ? 'on' : ''}" onclick="shiftPickMonth('${m.年月}')">${Number(m.年月.slice(5))}月</button>`).join('');
  return `<div class="section sh-months"><div class="fy-sw"><button class="icon-btn" title="前の年度" ${i > 0 ? `onclick="shiftPickFY(${fys[i - 1]})"` : 'disabled'}><i class="ti ti-chevron-left"></i></button><b>${SH.fy}年度</b><button class="icon-btn" title="次の年度" ${i >= 0 && i < fys.length - 1 ? `onclick="shiftPickFY(${fys[i + 1]})"` : 'disabled'}><i class="ti ti-chevron-right"></i></button></div><div class="chips">${chips}</div></div>`;
}
async function loadShift() {
  const all = startedMonths();
  if (!all.some(m => m.年月 === SH.month)) {
    const mk = all.filter(m => m.状態 === '作成中')[0] || all[all.length - 1];
    SH.month = mk ? mk.年月 : '';
  }
  if (SH.month) SH.fy = fyOf(SH.month);
  SH.data = null; SH.sel = null; SH.selEnd = null; SH.undo = []; SH.buf = null; SH.planOk = false; render();
  if (!SH.month) { render(); return; }
  try {
    const d = await ShiftAPI.get(S.garden, SH.month);
    d.conds = d.conds || {};
    d.staffAll = activeStaff(d.staff, d.conds);   // 休職中の人は出さない
    d.staff = d.staffAll.filter(s => !hiddenOnTable(s.id, d.conds));   // 「シフト表に出さない」人も出さない（入力済みのシフトは残す）
    SH.data = d;
    // 表に出さない人・休職中の人のシフトも持っておく（保存で消えないように）
    const toCells = list => { const o = {}; d.staffAll.forEach(s => o[s.id] = {}); (list || []).forEach(x => { (o[x.職員id] = o[x.職員id] || {})[x.日付] = { 記号: x.記号, 調整: x.調整 }; }); return o; };
    SH.plan = toCells(d.shifts);
    SH.hasActual = (d.actuals || []).length > 0;
    if (!SH.kind) SH.kind = isPublished() ? '実績' : '予定';   // 公開した月は、直す表（実績）を先に開く
    if (SH.kind === '実績' && !isPublished()) SH.kind = '予定';
    // 実績がまだないときは、発表した予定を写して始める
    SH.cells = SH.kind === '実績' && SH.hasActual ? toCells(d.actuals) : JSON.parse(JSON.stringify(SH.plan));
    SH.req = {};
    d.requests.forEach(r => { (SH.req[r.職員id] = SH.req[r.職員id] || {})[r.日付] = r; });
    SH.dirty = false;   // 予定を写しただけなら、まだ保存しなくてよい（直したときに保存を促す）
    reEval();
    autoFillCells();
  } catch (e) { handleError(e); }
  render();
}

// シフト表を開いたときの自動入力：日・祝日の「休」と、休み希望の「×」。入れたときは「保存する」が必要
function autoFillCells() {
  const c = fillClosedDays(), w = fillOffWishes();
  if (!c && !w) return;
  SH.dirty = true; reEval();
  toast(`${[c ? '日・祝日のマスに「休」' : '', w ? `休み希望のマスに「${symOfType('×')}」` : ''].filter(Boolean).join('、')}を入れました。よければ「保存する」を押してください`);
}
// 日・祝日（休園日）の空いているマスに「休」を入れる
function fillClosedDays() {
  const off = symOfType('休'); let n = 0;
  SH.ev.days.filter(day => !day.open).forEach(day => SH.data.staff.forEach(st => {
    const row = SH.cells[st.id] = SH.cells[st.id] || {};
    if (!row[day.ds] || !row[day.ds].記号) { row[day.ds] = { 記号: off, 調整: '' }; n++; }
  }));
  return n;
}
// 休み希望の日の空いているマスに「×」を入れて、休日に数える（自動作成しない園長・給食室の人も）。
// 受付中は職員が希望を変えられるので入れない。「作成中」の月だけ。番が入っているマスと相談済みのマスはそのまま
function fillOffWishes() {
  if (SH.kind === '実績' || (SH.data.month || {}).状態 !== '作成中' || isPublished()) return 0;   // 一度公開した月は、発表した予定を変えない
  const sym = symOfType('×'); let n = 0;
  SH.ev.days.filter(day => day.open).forEach(day => SH.data.staff.forEach(st => {
    const r = (SH.req[st.id] || {})[day.ds], row = SH.cells[st.id] = SH.cells[st.id] || {};
    if (!r || r.種別 !== '休み希望' || (row[day.ds] || {}).記号 || isConsulted(st.id, day.ds)) return;
    row[day.ds] = { 記号: sym, 調整: '' }; n++;
  }));
  return n;
}

function shiftCtx() {
  const d = SH.data;
  const hol = {}; (d.holidays || []).forEach(h => hol[h.日付] = h.名称);
  return {
    ym: SH.month, staff: d.staff, patterns: d.patterns, shifts: SH.cells, requests: withCommentReqs(SH.req),
    conds: d.conds || {}, rules: d.rules, holidays: hol, month: d.month,
  };
}
function reEval() { SH.ev = ShiftRules.evaluate(shiftCtx()); }

function shiftPickMonth(ym) {
  if (SH.dirty && !confirm('保存していない変更があります。月を切り替えますか？')) return;
  SH.month = ym; SH.dirty = false; SH.kind = ''; loadShift();
}
// 発表したシフト（予定）と、実際のシフト（実績）を切りかえる
function setShiftKind(k) {
  if (k === SH.kind) return;
  if (SH.dirty && !confirm('保存していない変更があります。切りかえますか？（変更は消えます）')) return;
  SH.kind = k; SH.dirty = false; SH.wishWarn = null; return loadShift();
}
// 一度でも「確定・公開」にした月か。作成中に戻したあとも分かるように、園のルールJSON「公開した月」に { 'YYYY-MM': true } で残す
function isPublished() {
  return ((SH.data || {}).month || {}).状態 === '確定' || SH.hasActual || !!(curRules().公開した月 || {})[SH.month];
}
async function markPublished(ym) {
  const m = curRules().公開した月 || {};
  if (!m[ym]) await saveRulesPatch({ 公開した月: Object.assign({}, m, { [ym]: true }) });
}
// 公開した月の「予定」を直そうとしたら、先に確認を出す（true＝止めた）。「それでも予定を直す」を選ぶと redo を実行し、表を開き直すまでは聞かない
function planGuard(redo) {
  if (SH.kind === '実績' || SH.planOk || !isPublished()) return false;
  SH.buf = null; SH.drag = false;
  S.sheet = { type: 'planwarn', redo }; render();
  return true;
}
function planWarnHTML() {
  return `<div class="sheet-h"><h3>発表したシフト（予定）を直そうとしています</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="alert alert-warn"><i class="ti ti-alert-triangle"></i><div><b>「確定・公開」後の修正は「実際のシフト（実績）」にお願いします。</b><br>${ymLabel(SH.month)}のシフトは、一度職員に発表しています。予定を直すと、発表したときの内容が残りません。</div></div>
    <button class="btn btn-green btn-block" onclick="planToActual()"><i class="ti ti-clipboard-check"></i>「実際のシフト（実績）」を開く</button>
    <button class="btn btn-ghost btn-block" style="margin-top:8px" onclick="planForce()">それでも予定を直す</button>`;
}
async function planToActual() {
  const sel = SH.sel; S.sheet = null;
  await setShiftKind('実績');
  if (sel && SH.kind === '実績' && SH.data) { SH.sel = sel; render(); }   // 直そうとしたマスを選んだままにする
}
function planForce() {
  const redo = S.sheet && S.sheet.redo;
  S.sheet = null; SH.planOk = true;
  if (redo) redo(); render();
}
function kindBarHTML(m) {
  if (!(isPublished() || SH.kind === '実績')) return '';
  const act = SH.kind === '実績';
  const note = act ? (SH.hasActual ? '月の途中の有給・番の変更などを入れる表です。予定とちがうマスは点線で囲みます。職員のアプリには「予定」が出ます。'
      : 'いまは発表した予定と同じ内容です。変更があったら、ここで直して「保存する」を押してください。職員のアプリには「予定」が出ます。')
    : m.状態 === '確定' ? '職員に発表した表です（職員のアプリに出ています）。発表したあとの変更は「実績」に入れてください。'
    : '一度発表した表です（いまは「' + stateLabel(m.状態) + '」なので、職員のアプリには出ていません）。発表したあとの変更は「実績」に入れてください。';
  return `<div class="sh-kind ${act ? 'act' : ''}"><span class="sb-lbl">表</span>
    <button class="${act ? '' : 'on'}" onclick="setShiftKind('予定')"><i class="ti ti-speakerphone"></i>発表したシフト（予定）</button>
    <button class="${act ? 'on' : ''}" onclick="setShiftKind('実績')"><i class="ti ti-clipboard-check"></i>実際のシフト（実績）</button>
    <span class="sk-note">${note}</span></div>`;
}
// ---------- 表示する職員（ほかの現場に出勤している人などを、シフト表から外す） ----------
function openShowSheet() { S.sheet = { type: 'shshow' }; render(); }
function showSheetHTML() {
  const d = SH.data; if (!d) return '';
  const g = groupConf(), gOn = g.使う && (g.グループ || []).length;
  return `<div class="sheet-h"><h3>表示</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="vw-sec"><div class="vw-h"><i class="ti ti-palette"></i>表の見た目<span class="muted">（この端末だけ）</span></div>
      <label class="vw-row"><input type="checkbox" ${satColorOn() ? 'checked' : ''} onchange="setSatColor(this.checked)"><span>土曜の列に色を付ける</span></label>
      <div class="vw-row" onclick="openGroupSheet()" title="押すと、まとめ表示の設定を開きます"><span style="flex:1">まとめ表示（表の左に、クラスなどでまとめた列を出す）<span class="muted">：${gOn ? '使っている' : '使っていない'}</span></span>
        <span class="btn btn-ghost btn-sm"><i class="ti ti-layout-sidebar"></i>設定する</span></div></div>
    <div class="vw-sec"><div class="vw-h"><i class="ti ti-users"></i>表示する職員</div>
      <div class="note" style="margin-bottom:8px">チェックを外した職員は、この園のシフト表に出しません（ほかの現場に出勤している人など）。人数の判定・自動作成にも入りません。入力済みのシフトは消えず、希望の提出もこれまでどおりできます。押すとすぐ保存されます。</div>
      <div class="show-list">${d.staffAll.map(s => `<label class="show-row ${hiddenOnTable(s.id, d.conds) ? 'off' : ''}"><input type="checkbox" ${hiddenOnTable(s.id, d.conds) ? '' : 'checked'} onchange="toggleShowStaff('${s.id}', this.checked)"><span>${esc(s.職員名)}</span><small>${esc(s.担当クラス || '')}</small></label>`).join('')}</div></div>`;
}
async function toggleShowStaff(id, on) {
  const d = SH.data;
  const c = Object.assign({}, d.conds[id] || {});
  if (on) delete c.表に出さない; else c.表に出さない = true;
  try {
    await ShiftAPI.saveCond(id, c);
    d.conds[id] = c; if (S.boot.conds) S.boot.conds[id] = c;
    d.staff = d.staffAll.filter(s => !hiddenOnTable(s.id, d.conds));
    SH.sel = null; SH.selEnd = null;
    reEval(); toast(on ? 'シフト表に表示します' : 'シフト表から外しました');
  } catch (e) { handleError(e); }
  render();
}

// ---------- 表示用 ----------
// 「希望・連絡」の文から、日付（22日・4日・22日、29日・25〜27日など）を拾って、その日の文を返す { 日: [文] }
function commentDays(text) {
  const out = {}, t = String(text || '').replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
  t.split(/[。\n！!？?]/).map(x => x.trim()).filter(Boolean).forEach(sen => {
    const re = /((?:\d{1,2}\s*日?\s*[、,・とや～〜\-]\s*)*\d{1,2})\s*日/g; let m;
    while ((m = re.exec(sen))) {
      // 「どこかで1日」「2日間」「月に1日」など、日にちではなく日数の言い方は外す
      const before = sen.slice(Math.max(0, m.index - 4), m.index), after = sen.slice(m.index + m[0].length, m.index + m[0].length + 2);
      if (/どこか|月に|週に|あと|合計|計|毎月/.test(before) || /^(間|分|程度|くらい|ぐらい|ほど|以上|以内)/.test(after)) continue;
      const parts = m[1].split(/([～〜\-])/); let prev = null, range = false;
      parts.forEach(p => {
        if (/^[～〜\-]$/.test(p)) { range = true; return; }
        (p.match(/\d{1,2}/g) || []).forEach(n => {
          const v = Number(n);
          const add = d => { if (d >= 1 && d <= 31) { out[d] = out[d] || []; if (!out[d].includes(sen)) out[d].push(sen); } };
          if (range && prev != null && v >= prev) { for (let d = prev + 1; d <= v; d++) add(d); } else add(v);
          prev = v; range = false;
        });
      });
    }
  });
  return out;
}
// 「希望・連絡」の文を、日ごとの希望に読みかえる（自動作成と判定に使う。希望提出で入れた希望があれば、そちらを優先）
// 読めるもの：休み・有給（有休）・夏季・早番・遅番・○番・○時まで（早退）・○時から。NG・不可・以外などの打ち消しは読まない
function commentWish(sen, ds) {
  const t = String(sen || '').replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\d{1,2}\s*月\s*/g, '');
  if (/NG|ＮＧ|不可|できない|出来ない|無理|避け|以外|ダメ|だめ|いや|嫌|なし|無し/.test(t)) return null;
  const r = (SH.data && SH.data.rules) || {}, wd = new Date(ds).getDay();
  const early = String(((r.早番 || {}).番) || '1'), late = String(wd === 6 ? ((r.遅番 || {}).土曜 || '7') : ((r.遅番 || {}).平日 || '8'));
  const has = sym => (SH.data.patterns || []).some(p => p.記号 === sym);
  if (/有給|有休|年休/.test(t)) return { 種別: '有給希望', 値: '' };
  if (/夏季|夏休/.test(t)) return { 種別: '夏季休暇希望', 値: '' };
  if (/午前|午後|半休|半日/.test(t)) return null;
  let m = /(\d{1,2})(?::(\d{2})|時(半)?)\s*(まで|に?帰|に?退勤|早退|上が)/.exec(t);
  if (m) return { 種別: '時間希望', 値: `${Number(m[1])}:${m[2] || (m[3] ? '30' : '00')}まで` };
  m = /(\d{1,2})(?::(\d{2})|時(半)?)\s*(から|以降|に?出勤)/.exec(t);
  if (m) return { 種別: '時間希望', 値: `${Number(m[1])}:${m[2] || (m[3] ? '30' : '00')}から` };
  if (/早番/.test(t) && has(early)) return { 種別: '番希望', 値: early };
  if (/遅番/.test(t) && has(late)) return { 種別: '番希望', 値: late };
  m = /(?:^|[^\d])(\d{1,2}(?:\(\d+h\))?)\s*番/.exec(t.replace(/\d{1,2}\s*日/g, ''));
  if (m && has(m[1])) return { 種別: '番希望', 値: m[1] };
  if (/休み|休ませ|お休|休暇|休日|(?<!有)休(?!憩)/.test(t)) return { 種別: '休み希望', 値: '' };
  return null;
}
function withCommentReqs(req) {
  const d = SH.data; if (!d || !(d.comments || []).length) return req;
  const out = {}; Object.keys(req || {}).forEach(k => out[k] = Object.assign({}, req[k]));
  d.comments.forEach(c => {
    const days = commentDays(c.コメント);
    Object.keys(days).forEach(n => {
      const ds = `${SH.month}-${String(n).padStart(2, '0')}`;
      if ((out[c.職員id] || {})[ds]) return;   // 希望提出の希望が先
      let w = null; days[n].some(sen => (w = commentWish(sen, ds)));
      if (w) { out[c.職員id] = out[c.職員id] || {}; out[c.職員id][ds] = Object.assign({ 連絡から: true }, w); }
    });
  });
  return out;
}
// 長い記号（6(6h)・③+0.5・時刻など）は文字を小さくして、列の幅が広がらないようにする
function txLen(t) { const n = String(t || '').length; return n >= 6 ? 'tx-xl' : n >= 3 ? 'tx-l' : ''; }
function cellText(c) {
  if (!c || !c.記号) return '';
  const a = Number(c.調整) || 0;
  if (!a) return c.記号;
  // 時間を足し引きした番は、番の数字を〇で囲む（例：③+0.5）
  const n = /^\d+$/.test(c.記号) ? Number(c.記号) : 0;
  const sym = n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : c.記号;
  return sym + (a > 0 ? '+' : '') + a;
}
function cellKindClass(info) {
  return { work: 'k-work', off: 'k-off', offreq: 'k-req', paid: 'k-paid', half: 'k-half', special: 'k-sp', unknown: 'k-unk' }[info.kind] || '';
}

function shiftHTML() {
  if (!startedMonths().length) return `<div class="empty">まだ希望受付を始めた月がありません。<br>左のメニューの「希望受付開始」で受付を始めると、ここにその月が出ます。</div>`;
  const d = SH.data;
  if (!d) return `${shiftMonthBarHTML()}<div class="loading"><i class="ti ti-loader-2"></i>読み込み中…</div>`;

  const ev = SH.ev;
  const nErr = ev.issues.filter(i => i.level === 'error').length;
  const nWarn = ev.issues.length - nErr;
  const m = d.month || {};

  const toolbar = `<div class="sh-stepbar"><span class="sb-lbl">この月の状態</span>${monthStepHTML(m.年月 ? m : { 年月: SH.month, 状態: '準備中' })}</div>${kindBarHTML(m)}<div class="sh-toolbar">
    ${SH.kind === '実績' ? '' : '<button class="btn btn-green btn-sm" onclick="openGenSheet()"><i class="ti ti-wand"></i>自動作成</button>'}
    <button class="btn ${SH.dirty ? 'btn-primary' : 'btn-ghost'} btn-sm" id="shSave" onclick="saveShift()" ${SH.busy ? 'disabled' : ''}><i class="ti ti-device-floppy"></i>${SH.busy ? '保存中…' : SH.dirty ? '保存する' : SH.kind === '実績' && !SH.hasActual ? '変更なし' : '保存済み'}</button>
    <button class="btn btn-ghost btn-sm issue-btn" onclick="SH.showIssues=!SH.showIssues;render()">
      <span class="dot-e">●</span>${nErr} <span class="dot-w">●</span>${nWarn} <i class="ti ti-chevron-${SH.showIssues ? 'up' : 'down'}"></i></button>
    ${ev.monthly ? `<span class="ratio-badge ${ev.monthly.ratio >= ev.monthly.target ? 'ok' : 'ng'}" title="月次報告と同じ見方：保育士の常勤換算 ${ev.monthly.hFte.toFixed(2)}人 ÷ 必要な保育従事者 ${ev.monthly.need}人（在籍${ev.monthly.kids}人から計算）">保育士比率 ${Math.min(100, ev.monthly.ratio)}%<small>（申請 ${ev.monthly.target}%）</small></span>` : ''}
    <span class="sh-spacer"></span>
    <span class="move-dir" title="記号を入れたあと、どちらのマスへ進むか（この端末に保存）">入力後<button class="${moveDir() === 'right' ? 'on' : ''}" onclick="setMoveDir('right')">→ 右</button><button class="${moveDir() === 'down' ? 'on' : ''}" onclick="setMoveDir('down')">↓ 下</button></span>
    <button class="btn btn-ghost btn-sm" onclick="openShowSheet()" title="表示する職員・まとめ表示・土曜の列の色"><i class="ti ti-eye"></i>表示</button>
    <button class="btn btn-ghost btn-sm" onclick="copyShiftForExcel()"><i class="ti ti-clipboard-copy"></i>Excel用コピー</button>
    <button class="btn btn-ghost btn-sm" onclick="downloadShiftCSV()"><i class="ti ti-download"></i>CSV</button>
    <button class="btn btn-ghost btn-sm" onclick="openPrintSheet()" title="シフト表／延長・相殺表を、A4横1枚で印刷"><i class="ti ti-printer"></i>印刷</button>
  </div>`;

  const issues = SH.showIssues ? `<div class="card issue-list">${ev.issues.length ? ev.issues.map((it, i) =>
    `<div class="issue ${it.level}" onclick="jumpIssue(${i})"><i class="ti ${it.level === 'error' ? 'ti-alert-circle' : 'ti-alert-triangle'}"></i>${esc(it.msg)}</div>`).join('')
    : '<div class="empty">問題はありません</div>'}</div>` : '';

  return `${shiftMonthBarHTML()}
    ${wishWarnHTML()}${toolbar}${issues}${ruleMemoHTML()}
    <div class="muted sh-help">マスを押して番を選びます。<b>まとめて入力</b>：ドラッグかShift＋クリックで範囲を選んでから記号を押す。<span class="pc-only"><b>キーボード</b>：1〜9・k=休・x=×・y=有・h=半をそのまま打つ（「1」「h」で1半、「h」「5」で半5）。矢印・Enter・Tabで移動、Deleteで消す、Ctrl+Zで元に戻す、Ctrl+C／Ctrl+VでExcelとコピー・貼り付け。</span><span class="req-dot"></span>は希望のある日（<span class="req-dot ok"></span>は希望とちがうが「このままでOK」にした日）。日付を押すと30分ごとの配置を確認できます。表の下の「1番」「3番」などの名前を押すと、その行に色を付けたり消したりできます。</div>
    ${shiftTableHTML()}
    ${commentsHTML()}
    <div style="height:${SH.sel ? 220 : 20}px"></div>
    ${SH.sel ? paletteHTML() : SH.evDay ? eventPaletteHTML() : ''}`;
}

function shiftTableHTML() {
  const d = SH.data, ev = SH.ev;
  const days = ev.days;
  const pm = {}; d.patterns.forEach(p => pm[p.記号] = p);
  const workPats = d.patterns.filter(p => p.種別 === '勤務');
  const hasSalary = d.staff.some(s => ((d.conds || {})[s.id] || {}).時給);
  const dcls = day => !day.open ? 'closed' : day.sat ? 'sat' : '';

  // ---- 見出し ----
  const [yy, mm] = String(SH.month || "").split("-");
  const G = groupCells(d.staff);
  SH.gcol = G ? 2 : 1;
  let head = `<tr><th class="sticky th-month" colspan="${SH.gcol}"><div class="th-ym"><span class="th-y">${esc(yy)}年</span><span class="th-m">${Number(mm)}月</span></div>${SH.kind === '実績' ? '<div class="th-kind">実績</div>' : ''}</th>`;
  days.forEach(day => {
    const ds = ev.daySum[day.ds];
    const st = ds.status === 'error' ? '<span class="st-e">✕</span>' : ds.status === 'warn' ? '<span class="st-w">!</span>' : ds.status === 'ok' ? '<span class="st-o">○</span>' : '';
    head += `<th class="${dcls(day)} ${day.wd === 0 ? 'sun' : ''}" onclick="openDayDetail('${day.ds}')" style="cursor:pointer">${day.d}<br><small>${WD_S[day.wd]}</small><br>${st}</th>`;
  });
  const sumHeads = ['休日', '出勤', '土休', '有給'].concat(workPats.map(p => p.記号), ['遅番', '時間', '常勤換算'], hasSalary ? ['給与目安'] : []);
  // 右の集計：休み・出勤 ／ 番の回数 ／ 時間・換算 の3つに分けて、色と区切り線で見分ける
  const sumGrp = sumHeads.map((h, i) => i < 4 ? 'sg-off' : i < 4 + workPats.length ? 'sg-pat' : 'sg-tot');
  const sumCls = i => `${sumGrp[i]} ${i === 0 ? 'sum-first' : sumGrp[i] !== sumGrp[i - 1] ? 'sg-start' : ''}`;
  head += sumHeads.map((h, i) => `<th class="sum-h ${sumCls(i)}">${esc(h)}</th>`).join('') + '</tr>';

  // ---- 職員の行 ----
  const inSel = {}; if (isMulti()) selRange().forEach(x => inSel[x.sid + '|' + x.ds] = true);
  // クラスの境界線（職員タブの「並べ替え」で、引く・引かないを決められる）
  const cmtDays = {}; (d.comments || []).forEach(c => cmtDays[c.職員id] = commentDays(c.コメント));
  const rows = d.staff.map((st, si) => {
    const clsEnd = boundaryAfter(d.staff, si, d.rules) || si === d.staff.length - 1;   // いちばん下の人の下にも線
    const sum = ev.staffSum[st.id];
    const cm = (d.comments || []).find(c => c.職員id === st.id);
    let tds = '';
    days.forEach(day => {
      const c = (SH.cells[st.id] || {})[day.ds];
      const info = ShiftRules.cellInfo(c, pm);
      const r = (SH.req[st.id] || {})[day.ds];
      const flags = ((ev.cellFlags[st.id] || {})[day.ds]) || [];
      const fl = flags.some(f => f.level === 'error') ? 'f-err' : flags.length ? 'f-warn' : '';
      const sel = SH.sel && SH.sel.sid === st.id && SH.sel.ds === day.ds ? 'sel' : (inSel[st.id + '|' + day.ds] ? 'insel' : '');
      const reqTitle = r ? (r.種別 === '番希望' ? r.値 + (/番$/.test(r.値) ? '希望' : '番希望') : r.種別 === '時間希望' ? '時間希望：' + r.値 : r.種別) : '';
      const title = [reqTitle, ...flags.map(f => f.msg)].filter(Boolean).join('\n');
      const ghost = !c && r ? `<span class="ghost">${esc(r.種別 === '休み希望' ? symOfType('×') : r.種別 === '有給希望' ? symOfType('有') : r.種別 === '番希望' ? r.値 : r.種別 === '午前半休希望' ? '前半' : r.種別 === '午後半休希望' ? '後半' : r.種別 === '夏季休暇希望' ? '夏季' : '時')}</span>` : '';
      const col = cellColorOf(st.id, day.ds);
      const cmt = ((cmtDays[st.id] || {})[Number(day.ds.slice(8))]) || null;
      const pc = SH.kind === '実績' ? (SH.plan[st.id] || {})[day.ds] : null;
      const diff = SH.kind === '実績' && cellText(pc) !== cellText(c);
      const title2 = [diff ? `予定は「${cellText(pc) || '空欄'}」` : '', col ? col.名前 : '', title, cmt ? '希望・連絡：' + cmt.join(' ') : ''].filter(Boolean).join('\n');
      tds += `<td class="cell ${dcls(day)} ${cellKindClass(info)} ${fl} ${sel} ${col ? 'colored' : ''} ${diff ? 'diff' : ''} ${txLen(cellText(c))}" ${col ? `style="background:${esc(col.色)};color:${textOn(col.色)}"` : ''} title="${esc(title2)}" data-k="${st.id}|${day.ds}" onclick="selCell('${st.id}','${day.ds}',event)" onmousedown="cellDown('${st.id}','${day.ds}',event)" onmouseenter="cellEnter('${st.id}','${day.ds}')">${esc(cellText(c))}${ghost}${r || cmt ? `<span class="req-dot ${isConsulted(st.id, day.ds) ? 'ok' : ''}"></span>` : ''}</td>`;
    });
    const offCls = sum.assigned && sum.off !== sum.offTarget ? 'bad' : '';
    const z = v => v === 0 || v === '0' || v === '0.00' ? `<span class="z">${v}</span>` : v;   // 0 は薄く
    const vals = [
      `<span class="${offCls}">${sum.off}/${sum.offTarget}</span>`, sum.work, z(sum.sat), z(sum.paid),
      ...workPats.map(p => sum.perPat[p.記号] || ''),
      sum.late || '', z(round1(sum.hours)), sum.fte != null ? (sum.fte ? sum.fte.toFixed(2) : z('0.00')) : '',
      ...(hasSalary ? [sum.salary != null ? sum.salary.toLocaleString() : ''] : []),
    ];
    const pmemo = ((d.conds || {})[st.id] || {}).メモ || '';
    const tip = [cm && cm.コメント ? '希望・連絡：' + cm.コメント : '', pmemo ? 'この人のルール：' + pmemo : ''].filter(Boolean).join('\n');
    const ccol = classColor(st.担当クラス, d.rules);
    return `<tr class="${ccol ? 'cc-row' : ''} ${clsEnd ? 'cls-end' : ''}" style="${ccol ? `--cc:${esc(ccol)}` : ''}">${G && G[si] ? G[si] : ''}<td class="sticky name-cell" title="${esc(tip)}" style="${ccol ? `background:${esc(ccol)};box-shadow:inset 5px 0 0 ${esc(ccol)}` : ''}">
      <div class="nm">${esc(st.職員名)}${cm && cm.コメント ? ' <i class="ti ti-message" style="color:var(--gd)"></i>' : ''}${pmemo ? ' <i class="ti ti-notes" style="color:var(--bl)"></i>' : ''}</div>
      <div class="cls">${esc([st.職種名 === '園長' || st.担当クラス === '園長' ? '園長' : '', !['保育士', 'その他'].includes(st.配置区分) ? st.配置区分 : ''].filter(Boolean).join('・'))}</div></td>
      ${tds}${vals.map((v, i) => `<td class="sum ${sumCls(i)}">${v}</td>`).join('')}</tr>`;
  }).join('');

  // ---- 下の集計 ----
  const foot = [];
  const frow = (label, fn, cls = '') => foot.push(`<tr class="foot ${cls}"><td class="sticky" colspan="${SH.gcol}">${label}</td>${days.map(day => `<td class="${dcls(day)}">${fn(day, ev.daySum[day.ds])}</td>`).join('')}<td colspan="${sumHeads.length}" class="sum-first"></td></tr>`);
  // 出勤人数（全員）・配置人数（配置基準に数える人）を番ごとの人数の上に
  frow('出勤人数', (day, x) => x.workers || '', 'foot-top');
  frow('配置人数', (day, x) => x.placed || '');
  frow('休み（休・×・有など）', (day, x) => x.offCount || '');
  // 色を付ける番：早番・遅番（平日）と、番の組み方（平日）の第1優先の番（例：1・3・5・8番）
  const rr = ShiftRules.mergeRules(d.rules || {});
  //   番の名前を押すと、色を付ける・はずすを切りかえられる（この端末に保存）
  const mainSyms = new Set(mainSymList(rr));
  workPats.forEach((p, i) => frow(`<span class="muted pat-lbl" title="押すと、この行の色を付ける・はずす" onclick="toggleMainSym('${esc(p.記号)}')">${esc(p.記号)}番</span>`, (day, x) => (x.perPat[p.記号] || '') + (x.noH && x.noH[p.記号] ? '<span class="no-h">保育士<br>不在</span>' : ''), 'foot-pat' + (i === 0 ? ' foot-top' : '') + (mainSyms.has(String(p.記号)) ? ' foot-main' : '')));
  frow('必要数（最大）', (day, x) => x.open && x.peakNeed ? x.peakNeed : '');
  frow('最小の余裕', (day, x) => x.open && x.minSlack != null ? `<span class="${x.minSlack < 0 ? 'bad' : x.minSlack === 0 ? 'tight' : ''}">${x.minSlack}</span>` : '');
  frow('判定', (day, x) => {
    if (!x.open) return '';
    if (x.status === 'none') return '';
    const e = x.problems.filter(p => p.level === 'error');
    if (!e.length) return '<span class="st-o">○</span>';
    // 配置基準が足りない時間帯＝「基準／未満」。早番・最終の番の保育士不在は、番ごとの人数の欄に出すのでここには出さない
    const lbl = [];
    if (e.some(p => p.msg.includes('〜'))) lbl.push('基準<br>未満');
    else if (e.some(p => p.msg.includes('休憩'))) lbl.push('休憩');
    else if (e.some(p => !p.msg.includes('保不在'))) lbl.push('要<br>確認');
    if (!lbl.length) return '';
    return `<span class="bad" style="cursor:pointer" title="${esc(e.map(p => p.msg).join('\n'))}" onclick="openDayDetail('${day.ds}')">${lbl.join('<span class="jdg-sep"></span>')}</span>`;
  }, 'foot-judge');
  // クラスごとの出勤は「判定」の下
  const classes = [];
  d.staff.forEach(s => { if (s.担当クラス && ShiftRules.category(s) && !classes.includes(s.担当クラス)) classes.push(s.担当クラス); });
  classes.forEach((c, i) => frow(`${classDot(c)}<span class="muted">${esc(c)}</span> 出勤`, (day, x) => x.open ? (x.classWork[c] || 0) : '', i === 0 ? 'foot-top' : ''));


  return `<div class="tbl-wrap sh-wrap"><table class="tbl sh-tbl ${satColorOn() ? '' : 'no-sat'} ${G ? 'grouped' : ''}"><thead>${head}</thead><tbody>${eventRowHTML(days, dcls, sumHeads.length, [4, workPats.length, sumHeads.length - 4 - workPats.length])}${rows}${spacerRow(days.length + sumHeads.length + SH.gcol)}${legendRowHTML(days.length + sumHeads.length + SH.gcol)}${spacerRow(days.length + sumHeads.length + SH.gcol)}${foot.join('')}</tbody></table></div>`;
}

function round1(x) { return Math.round(x * 10) / 10; }

function commentsHTML() {
  const d = SH.data;
  const list = d.staff.map(s => ({ s, c: (d.comments || []).find(c => c.職員id === s.id) })).filter(x => x.c && x.c.コメント);
  if (!list.length) return '';
  return `<div class="section"><div class="section-title"><i class="ti ti-message"></i>希望・連絡</div></div>
    <div class="card">${list.map(x => `<div class="cmt-item"><div class="cmt-name">${esc(x.s.職員名)}</div><div class="cmt-text">${esc(x.c.コメント)}</div></div>`).join('')}</div>`;
}

// ---------- セルの編集 ----------
//  ・クリックで選択、Shift＋クリック／ドラッグで範囲選択（まとめて入力）
//  ・キーボードで記号を直接入力（1〜9、10、1半、半5、k=休、x=×、y=有、h=半）
//  ・Ctrl+Z で元に戻す、Ctrl+C / Ctrl+V でExcelとコピー・貼り付け
SH.selEnd = null; SH.undo = []; SH.buf = null; SH.drag = false;

function normSym(s) {
  return String(s || '').trim()
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[①-⑳]/g, c => String(c.charCodeAt(0) - 0x2460 + 1))   // ①〜⑳ は数字に戻す
    .replace(/[＋]/g, '+').replace(/[−－]/g, '-')
    .replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/ｈ/g, 'h')
    .replace(/\s/g, '');
}
// 入力できる記号の一覧（勤務パターン＋半休の組み合わせ）
function knownSyms() {
  const pats = SH.data.patterns;
  const list = pats.map(p => p.記号);
  pats.filter(p => p.種別 === '勤務').forEach(p => { list.push(p.記号 + '半', '半' + p.記号); });
  return Array.from(new Set(list));
}
function symValid(sym) {
  if (!sym) return false;
  if (knownSyms().includes(sym)) return true;
  return /^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(sym);
}

function selRange() {
  if (!SH.sel) return [];
  const staff = SH.data.staff, days = SH.ev.days;
  const a = SH.sel, b = SH.selEnd || SH.sel;
  const r1 = staff.findIndex(s => s.id === a.sid), r2 = staff.findIndex(s => s.id === b.sid);
  const c1 = days.findIndex(d => d.ds === a.ds), c2 = days.findIndex(d => d.ds === b.ds);
  const out = [];
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
    for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) out.push({ sid: staff[r].id, ds: days[c].ds, r, c });
  return out;
}
function isMulti() { return SH.selEnd && (SH.selEnd.sid !== SH.sel.sid || SH.selEnd.ds !== SH.sel.ds); }

function selCell(sid, ds, ev) {
  SH.buf = null; SH.evDay = null;
  if (ev && ev.shiftKey && SH.sel) SH.selEnd = { sid, ds };
  else { SH.sel = { sid, ds }; SH.selEnd = null; }
  render();
}
// ドラッグで範囲選択（PC）
function cellDown(sid, ds, ev) {
  if (ev.button !== 0 || ev.shiftKey) return;
  SH.drag = true; SH.buf = null; SH.evDay = null;
  SH.sel = { sid, ds }; SH.selEnd = null;
  paintSel();
}
function cellEnter(sid, ds) {
  if (!SH.drag) return;
  SH.selEnd = { sid, ds };
  paintSel();
}
document.addEventListener('mouseup', () => { if (SH.drag) { SH.drag = false; render(); } });
function paintSel() {
  const set = {}; selRange().forEach(x => set[x.sid + '|' + x.ds] = true);
  document.querySelectorAll('.sh-tbl td.cell').forEach(td => {
    const on = set[td.dataset.k];
    td.classList.toggle('insel', !!on);
    td.classList.toggle('sel', !!SH.sel && td.dataset.k === SH.sel.sid + '|' + SH.sel.ds);
  });
}

function pushUndo() {
  SH.undo.push(JSON.stringify(SH.cells));
  if (SH.undo.length > 50) SH.undo.shift();
}
function undoShift() {
  if (!SH.undo.length) { toast('元に戻せる操作がありません'); return; }
  SH.cells = JSON.parse(SH.undo.pop());
  SH.dirty = true; SH.buf = null;
  reEval(); render();
}

function putCell(sid, ds, val) {
  if (!SH.cells[sid]) SH.cells[sid] = {};
  if (val) SH.cells[sid][ds] = val; else delete SH.cells[sid][ds];
  SH.dirty = true;
}
// 選んでいるマスすべてに fn(今の値) の結果を入れる
function applySel(fn, advance) {
  const cells = selRange();
  if (!cells.length) return;
  if (planGuard(() => applySel(fn, advance))) return;
  SH.wishWarn = null;
  const one = !isMulti() && cells.length === 1 ? cells[0] : null;
  pushUndo();
  cells.forEach(x => putCell(x.sid, x.ds, fn((SH.cells[x.sid] || {})[x.ds], x)));
  reEval();
  // 1マスだけ自分で入れて、希望と合わなくなったとき：下にお知らせ（元に戻す／相談済みにする）
  if (one) wishCheck(one.sid, one.ds);
  if (advance && !isMulti()) advanceSel(); else render();
}
// ---------- 希望とちがう内容を入れたときのお知らせ ----------
// そのマスの「希望との照合」の注意（メッセージに「希望」を含むもの）
function wishFlags(sid, ds) {
  return (((SH.ev && SH.ev.cellFlags[sid]) || {})[ds] || []).filter(f => /希望/.test(f.msg)).map(f => f.msg);
}
function consultedMap() { return curRules().相談済み || {}; }
function isConsulted(sid, ds) { return !!consultedMap()[sid + '|' + ds]; }
function wishWarnHTML() {
  const w = SH.wishWarn; if (!w) return '';
  const st = SH.data.staff.find(s => s.id === w.sid);
  const [, mo, d] = w.ds.split('-').map(Number);
  const r = (SH.req[w.sid] || {})[w.ds];
  const wish = r ? (r.種別 === '番希望' ? r.値 + (/番$/.test(r.値) ? '' : '番') : r.種別 === '時間希望' ? '時間 ' + r.値 : r.種別.replace(/希望$/, '')) : '';
  const pop = w.fresh; w.fresh = false;   // 出たときだけ動かす
  return `<div class="wish-warn ${SH.sel ? 'top' : ''} ${pop ? 'pop' : ''}"><i class="ti ti-alert-triangle"></i>
    <div class="ww-msg"><b>${esc(st ? st.職員名 : '')}さん</b>の${mo}月${d}日の希望は「${esc(wish)}」です<span class="ww-sub">本人と話して決めたなら「このままでOK」で、赤い印が消えます</span></div>
    <button class="btn btn-sm ww-undo" onclick="wishUndo()"><i class="ti ti-arrow-back-up"></i>元に戻す</button>
    <button class="btn btn-sm ww-ok" onclick="wishConsult('${w.sid}','${w.ds}', true)" title="本人と相談して決めたとき。希望とちがっても、赤い印（エラー）を出さないようにします"><i class="ti ti-check"></i>このままでOK</button>
    <button class="ww-x" onclick="SH.wishWarn=null;render()" title="閉じる"><i class="ti ti-x"></i></button></div>`;
}
function wishCheck(sid, ds) {
  if (SH.kind === '実績') { SH.wishWarn = null; return; }   // 実績は、実際にあったことを入れる表なので希望とくらべない
  const now = wishFlags(sid, ds);
  SH.wishWarn = now.length ? { sid, ds, msg: now[0], fresh: true } : null;
}
function wishUndo() { SH.wishWarn = null; undoShift(); }
// 相談済み：園のルールJSON「相談済み」に { '職員id|日付': true } で保存。4か月より前の分は消す
async function wishConsult(sid, ds, on) {
  const cutoff = (() => { const d = new Date(); d.setMonth(d.getMonth() - 4); return d.toISOString().slice(0, 10); })();
  const m = {};
  Object.keys(consultedMap()).forEach(k => { if (k.split('|')[1] >= cutoff) m[k] = true; });
  if (on) m[sid + '|' + ds] = true; else delete m[sid + '|' + ds];
  SH.wishWarn = null;
  await saveRulesPatch({ 相談済み: m }, on ? 'このままでOKにしました（赤い印を消しました）' : 'OKを外しました');
  reEval(); render();
}

function setSym(sym, advance = true) {
  sym = normSym(sym);
  applySel(() => ({ 記号: sym, 調整: '' }), advance);
}
function setCellPat(i, advance = true) {
  const p = SH.data.patterns[i]; if (!p || !SH.sel) return;
  SH.buf = null;
  setSym(p.記号, advance);
}
// 半休との組み合わせ：front=前半だけ勤務（1半）／後半だけ勤務（半5）
function halfCell(front) {
  const pm = {}; SH.data.patterns.forEach(p => pm[p.記号] = p);
  let changed = 0;
  applySel(c => {
    if (!c || !c.記号) return c;
    const base = c.記号.replace(/^半/, '').replace(/半$/, '');
    if (!pm[base] || pm[base].種別 !== '勤務') return c;
    const sym = front ? base + '半' : '半' + base;
    changed++;
    return { 記号: c.記号 === sym ? base : sym, 調整: c.調整 || '' };
  }, false);
  if (!changed) toast('先に番（1〜9など）を入れてから押してください');
}
// 押した値に置きかえる。選んだマスが全部その値なら外す（色のボタンと同じ動き）
function adjAllIs(v) { const l = selRange().map(x => (SH.cells[x.sid] || {})[x.ds]).filter(c => c && c.記号); return l.length > 0 && l.every(c => Number(c.調整) === v); }
function adjCell(v) {
  const off = adjAllIs(v);
  applySel(c => {
    if (!c || !c.記号) return c;
    return { 記号: c.記号, 調整: off ? '' : String(v) };
  }, false);
}
function customCell() {
  const v = prompt('時刻を入力してください（例：8:00-16:00）');
  if (v == null) return;
  const s = normSym(v).replace(/[~〜～]/, '-');
  if (!/^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(s)) { toast('「8:00-16:00」の形で入力してください'); return; }
  setSym(s, false);
}
function clearCell() { SH.buf = null; applySel(() => null, false); }
function typeSym(inputId) {
  const el = document.getElementById(inputId);
  const s = normSym(el.value).replace(/h/g, '半');
  const alias = { k: '休', x: '×', y: '有' };
  const sym = alias[s] ? symOfType(alias[s]) : s;
  if (!sym) return;
  if (!symValid(sym)) { toast(`「${sym}」は勤務パターンにありません（設定で追加できます）`); }
  setSym(sym, true);
  setTimeout(() => { const e = document.getElementById(inputId); if (e) e.focus(); }, 0);
}
// その園で「休」「×」「有」「半」にあたる記号（他園で記号が違っても動くように）
function symOfType(ch) {
  const t = { '休': '公休', '×': '希望休', '有': '有給', '半': '半休' }[ch];
  const p = SH.data.patterns.find(x => x.種別 === t);
  return p ? p.記号 : ch;
}

function paletteHTML() {
  const d = SH.data, sel = SH.sel;
  const st = d.staff.find(s => s.id === sel.sid);
  const c = (SH.cells[sel.sid] || {})[sel.ds];
  const r = (SH.req[sel.sid] || {})[sel.ds];
  const flags = isMulti() ? [] : (((SH.ev.cellFlags[sel.sid] || {})[sel.ds]) || []);
  const wd = WD_S[new Date(sel.ds).getDay()];
  const n = selRange().length;
  const reqTxt = !isMulti() && r ? `<span class="badge b-open">${esc(r.種別 === '番希望' ? r.値 + (/番$/.test(r.値) ? '希望' : '番希望') : r.種別 === '時間希望' ? r.値 : r.種別)}</span>` : '';
  const title = isMulti() ? `<b>${n}マスを選択中</b> <span class="muted">（押した記号がまとめて入ります）</span>`
    : `<b>${esc(st ? st.職員名 : '')}</b> ${Number(sel.ds.slice(8))}日（${wd}）`;
  const btn = (p, i) => `<button class="pal-btn ${c && c.記号 === p.記号 && !isMulti() ? 'on' : ''} ${p.種別 !== '勤務' ? 'pal-off' : ''}" onclick="setCellPat(${i})" title="${esc(p.開始 ? p.開始 + '〜' + p.終了 : p.種別)}">${esc(p.記号)}</button>`;
  const work = d.patterns.map((p, i) => p.種別 === '勤務' ? btn(p, i) : '').join('');
  const off = d.patterns.map((p, i) => p.種別 !== '勤務' ? btn(p, i) : '').join('');
  const base = c && c.記号 ? c.記号.replace(/^半/, '').replace(/半$/, '') : '';
  const isWork = d.patterns.some(p => p.記号 === base && p.種別 === '勤務');
  const ex = isWork ? base : '1';
  return `<div class="palette">
    <div class="pal-head">${title} ${reqTxt}
      ${flags.map(f => `<span class="pal-flag ${f.level}">${esc(f.msg)}</span>`).join('')}
      ${!isMulti() && isConsulted(sel.sid, sel.ds) ? `<span class="pal-flag consulted"><i class="ti ti-message-check"></i>希望とちがうがOK（相談済み） <a href="javascript:void 0" onclick="wishConsult('${sel.sid}','${sel.ds}', false)">外す</a></span>` : ''}
      <span class="sh-spacer"></span>
      <button class="btn btn-ghost btn-sm pal-edit" onclick="openPalEdit()" title="番・行事・色・調整のボタンをまとめて編集"><i class="ti ti-pencil"></i>編集</button>
      <button class="sheet-x" onclick="undoShift()" title="元に戻す（Ctrl+Z）"><i class="ti ti-arrow-back-up"></i></button>
      <button class="sheet-x" onclick="moveSel(0,-1)" title="前の日"><i class="ti ti-chevron-left"></i></button>
      <button class="sheet-x" onclick="moveSel(0,1)" title="次の日"><i class="ti ti-chevron-right"></i></button>
      <button class="sheet-x" onclick="SH.sel=null;SH.selEnd=null;render()"><i class="ti ti-x"></i></button></div>
    ${!isMulti() ? (() => { const cm = (d.comments || []).find(c => c.職員id === sel.sid); const l = cm ? (commentDays(cm.コメント)[Number(sel.ds.slice(8))] || []) : []; const w = l.length ? (shiftCtx().requests[sel.sid] || {})[sel.ds] : null; const wt = w && w.連絡から ? `（自動作成では「${w.種別 === '番希望' ? w.値 + '番希望' : w.種別 === '時間希望' ? w.値 : w.種別}」として扱います）` : w ? '（希望提出で入れた希望のほうを使います）' : l.length ? '（自動作成では読み取れない内容です）' : ''; if (!cm || !String(cm.コメント || '').trim()) return '';
      // 希望・連絡の全文を出し、この日についての文には印（黄色）を付ける
      let html = esc(String(cm.コメント).trim());
      l.forEach(x => { const e = esc(x); if (e && html.includes(e)) html = html.split(e).join(`<mark>${e}</mark>`); });
      return `<div class="pal-memo pal-cmt"><i class="ti ti-message"></i><div>希望・連絡：${html}${wt ? ` <span class="muted">${esc(wt)}</span>` : ''}</div></div>`; })() : ''}
    ${!isMulti() && ((d.conds || {})[sel.sid] || {}).メモ ? `<div class="pal-memo"><i class="ti ti-notes"></i>${esc(d.conds[sel.sid].メモ)}</div>` : ''}
    <div class="pal-row"><span class="pal-lbl">勤務</span><div class="pal-btns">${work}<span class="pal-sep"></span>${eventQuickBtns()}</div></div>
    <div class="pal-row"><span class="pal-lbl">休み</span><div class="pal-btns">${off}
      <button class="pal-btn pal-half" onclick="halfCell(true)" title="前半だけ勤務して後半は半休">${esc(ex)}半</button>
      <button class="pal-btn pal-half" onclick="halfCell(false)" title="前半は半休で後半だけ勤務">半${esc(ex)}</button></div></div>
    <div class="pal-row"><span class="pal-lbl">色</span><div class="pal-btns">${colorPaletteBtns()}</div></div>
    <div class="pal-row"><span class="pal-lbl">調整</span><div class="pal-btns">
      ${adjButtons().map(v => `<button class="pal-btn pal-adj ${adjAllIs(v) ? 'on' : ''}" onclick="adjCell(${v})" title="${v > 0 ? v + '時間のばす' : -v + '時間へらす'}（もう一度押すと外す）">${v > 0 ? '+' + v : '−' + (-v)}</button>`).join('')}
      <button class="pal-btn pal-adj" onclick="customCell()">時刻</button>
      <button class="pal-btn pal-clear" onclick="clearCell()" title="消す（Delete）"><i class="ti ti-eraser"></i></button>
      <span class="pal-type"><input class="input" id="palType" placeholder="直接入力（例：10・1半・半5）" onkeydown="if(event.key==='Enter'){event.preventDefault();typeSym('palType')}" autocomplete="off"><button class="pal-btn" onclick="typeSym('palType')">入れる</button></span>
    </div></div>
  </div>`;
}

function moveSel(dr, dc, extend) {
  if (!SH.sel) return;
  const staff = SH.data.staff, days = SH.ev.days;
  const from = extend ? (SH.selEnd || SH.sel) : SH.sel;
  let r = staff.findIndex(s => s.id === from.sid), c = days.findIndex(d => d.ds === from.ds);
  r = Math.max(0, Math.min(staff.length - 1, r + dr));
  c = c + dc;
  if (extend) c = Math.max(0, Math.min(days.length - 1, c));
  if (c >= days.length) { c = 0; r = Math.min(staff.length - 1, r + 1); }
  if (c < 0) { c = days.length - 1; r = Math.max(0, r - 1); }
  if (extend) SH.selEnd = { sid: staff[r].id, ds: days[c].ds };
  else { SH.sel = { sid: staff[r].id, ds: days[c].ds }; SH.selEnd = null; }
  render();
  const el = document.querySelector(extend ? '.sh-tbl td.insel:last-of-type' : '.sh-tbl td.sel');
  if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// キーボードでの直接入力。
// 「1」と押すとすぐ1が入って次の日へ進み、続けて「半」「0」などを押すと、さっきのマスが「1半」「10」に変わる
function keyType(k) {
  const alias = { k: '休', x: '×', y: '有', h: '半' };
  const ch = normSym(k);
  const syms = knownSyms();
  const isPrefix = t => syms.some(s => s.startsWith(t));
  const now = Date.now();
  // 続きの入力か
  if (SH.buf && now - SH.buf.at < 2000) {
    for (const t of [SH.buf.text + ch, SH.buf.text + (ch.toLowerCase() === 'h' ? '半' : ch)]) {
      if (isPrefix(t)) {
        SH.buf.text = t; SH.buf.at = now;
        if (symValid(t)) {
          pushUndo();
          putCell(SH.buf.sid, SH.buf.ds, { 記号: t, 調整: '' });
          reEval(); wishCheck(SH.buf.sid, SH.buf.ds); render();
        }
        return true;
      }
    }
  }
  // 新しい入力
  let t = ch;
  if (!isPrefix(t) && alias[ch.toLowerCase()]) t = symOfType(alias[ch.toLowerCase()]);
  if (!isPrefix(t)) return false;
  if (!SH.sel) return false;
  const target = { sid: SH.sel.sid, ds: SH.sel.ds };
  if (symValid(t)) {
    if (isMulti()) { SH.buf = null; setSym(t, false); return true; }
    if (planGuard(() => keyType(k))) return true;
    pushUndo();
    putCell(target.sid, target.ds, { 記号: t, 調整: '' });
    reEval(); wishCheck(target.sid, target.ds);
    SH.buf = { text: t, sid: target.sid, ds: target.ds, at: now };
    advanceSel();
  } else {
    SH.buf = { text: t, sid: target.sid, ds: target.ds, at: now };
  }
  return true;
}

document.addEventListener('keydown', e => {
  if (S.nav !== 'shift' || !SH.data || S.sheet) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { undoShift(); e.preventDefault(); return; }
  if (!SH.sel) return;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'c') { copySel(); e.preventDefault(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const dirs = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
  if (dirs[k]) { SH.buf = null; moveSel(dirs[k][0], dirs[k][1], e.shiftKey); e.preventDefault(); return; }
  if (k === 'Enter') { SH.buf = null; moveSel(e.shiftKey ? -1 : 1, 0); e.preventDefault(); return; }
  if (k === 'Tab') { SH.buf = null; moveSel(0, e.shiftKey ? -1 : 1); e.preventDefault(); return; }
  if (k === 'Delete' || k === 'Backspace') { clearCell(); e.preventDefault(); return; }
  if (k === 'Escape') { SH.sel = null; SH.selEnd = null; SH.buf = null; render(); return; }
  if (k.length === 1 && keyType(k)) e.preventDefault();
});

// コピー・貼り付け（Excelとやりとりできるタブ区切り）
function copySel() {
  const cells = selRange();
  const rows = {};
  cells.forEach(x => { (rows[x.r] = rows[x.r] || []).push(cellText((SH.cells[x.sid] || {})[x.ds])); });
  const text = Object.keys(rows).sort((a, b) => a - b).map(r => rows[r].join('\t')).join('\n');
  const done = () => toast(`${cells.length}マスをコピーしました`);
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  else fallbackCopy(text, done);
}
document.addEventListener('paste', e => {
  if (S.nav !== 'shift' || !SH.data || !SH.sel || S.sheet) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea') return;
  const text = (e.clipboardData || window.clipboardData).getData('text');
  if (!text) return;
  e.preventDefault();
  pasteText(text);
});
function pasteText(text) {
  if (planGuard(() => pasteText(text))) return;
  const staff = SH.data.staff, days = SH.ev.days;
  const r0 = staff.findIndex(s => s.id === SH.sel.sid), c0 = days.findIndex(d => d.ds === SH.sel.ds);
  const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map(l => l.split('\t'));
  pushUndo();
  let n = 0;
  lines.forEach((cols, i) => cols.forEach((v, j) => {
    const st = staff[r0 + i], day = days[c0 + j];
    if (!st || !day) return;
    const m = /^(.*?)([+-]\d+(?:\.\d+)?)?$/.exec(normSym(v));
    const sym = m[1], adj = m[2] ? String(Number(m[2])) : '';
    putCell(st.id, day.ds, sym ? { 記号: sym, 調整: adj } : null); n++;
  }));
  reEval(); render();
  toast(`${n}マスを貼り付けました（Ctrl+Zで元に戻せます）`);
}
// ---------- 保存・状態 ----------
async function saveShift() {
  if (SH.busy) return;
  SH.busy = true;
  const b = document.getElementById('shSave'); if (b) b.disabled = true;
  try {
    const cells = [];
    Object.entries(SH.cells).forEach(([sid, row]) => Object.entries(row).forEach(([ds, c]) => {
      if (c && c.記号) cells.push({ 職員id: sid, 日付: ds, 記号: c.記号, 調整: c.調整 || '' });
    }));
    await ShiftAPI.save(S.garden, SH.month, cells, SH.kind);
    SH.dirty = false;
    if (SH.kind === '実績') SH.hasActual = true; else SH.plan = JSON.parse(JSON.stringify(SH.cells));
    toast(SH.kind === '実績' ? '実際のシフト（実績）を保存しました' : '保存しました');
  } catch (e) { handleError(e); }
  SH.busy = false;
  render();
}

function changeMonthState(state) { return setMonthState(SH.data.month.年月, state); }

function jumpIssue(i) {
  const it = SH.ev.issues[i];
  if (it.ds && !it.sid) { openDayDetail(it.ds); return; }
  if (it.sid) {
    const ds = it.ds || (SH.ev.days.find(d => d.open) || SH.ev.days[0]).ds;
    SH.sel = { sid: it.sid, ds };
    render();
    const el = document.querySelector('.sh-tbl td.sel');
    if (el) el.scrollIntoView({ block: 'center', inline: 'center' });
  }
}

// ---------- 自動作成 ----------
function openGenSheet() { if (planGuard(openGenSheet)) return; S.sheet = { type: 'gen' }; render(); }
function genSheetHTML() {
  const filled = Object.values(SH.cells).some(r => Object.keys(r).length);
  return `<div class="sheet-h"><h3>シフトの自動作成</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="note" style="margin-bottom:12px">次の順番で作ります。
      <ol style="margin:6px 0 0 18px">
        <li>休み希望（×）・有給希望（有）・夏季休暇の希望（夏季）・休園日・固定休を入れる。午前・午後半休の希望は、入った番を「半5」「1半」の形にする</li>
        <li>公休数に合わせて休みを割り振る（連勤上限を超えないように。連勤を少なめにしたい人は長い連勤から区切る。余裕のある日・土曜を優先）</li>
        <li>番の希望・決まった番の人を入れる</li>
        <li>早番・最終の番に、人数と保育士1名以上を入れる（回数が偏らないように）</li>
        <li>残りの人を、人が足りない時間帯を埋める番に入れる</li>
      </ol>
      作成後は警告を見ながら手で調整し、「保存する」を押してください。</div>
    <div class="btn-row">
      ${filled ? `<button class="btn btn-ghost" style="flex:1" onclick="runGenerate('fill')"><i class="ti ti-square-plus"></i>空欄だけ埋める</button>` : ''}
      <button class="btn btn-green" style="flex:1" onclick="runGenerate('all')"><i class="ti ti-wand"></i>${filled ? '全部作り直す' : '作成する'}</button>
    </div>`;
}
function runGenerate(mode) {
  if (mode === 'all' && Object.values(SH.cells).some(r => Object.keys(r).length) && !confirm('入力済みのシフトを消して作り直します。よろしいですか？')) return;
  const t0 = Date.now();
  pushUndo();
  const keep = SH.cells, shown = {}; SH.data.staff.forEach(s => shown[s.id] = true);
  SH.cells = ShiftRules.generate(shiftCtx(), mode);
  Object.keys(keep).forEach(id => { if (!shown[id]) SH.cells[id] = keep[id]; });   // 表に出さない人のシフトはそのまま
  SH.dirty = true;
  reEval();
  S.sheet = null;
  const nErr = SH.ev.issues.filter(i => i.level === 'error').length;
  toast(`作成しました（${Date.now() - t0}ms）。警告${nErr}件を確認して保存してください`);
  render();
}

// ---------- 日の詳細（30分ごと） ----------
function openDayDetail(ds) { S.sheet = { type: 'daydetail', ds }; render(); }
function dayDetailHTML() {
  const ds = S.sheet.ds;
  const x = SH.ev.daySum[ds];
  const F = ShiftRules.fromMin;
  const wd = WD_S[new Date(ds).getDay()];
  if (!x.open) return `<div class="sheet-h"><h3>${Number(ds.slice(8))}日（${wd}）</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div><div class="empty">休園日です</div>`;
  const rows = x.slots.map(s => `<tr class="${s.ok ? '' : 'bad-row'}"><td>${F(s.t)}</td><td>${s.children}</td><td><b>${s.need || '-'}</b></td><td>${s.H}</td><td>${s.M}</td><td>${s.K}</td><td>${s.all}</td>
    <td class="${s.slack != null && s.slack < 0 ? 'bad' : s.slack === 0 ? 'tight' : ''}">${s.slack != null ? s.slack : ''}</td><td class="bad" style="text-align:left">${esc(s.problems.join('・'))}</td></tr>`).join('');
  const probs = x.problems.length ? x.problems.map(p => `<div class="issue ${p.level}"><i class="ti ${p.level === 'error' ? 'ti-alert-circle' : 'ti-alert-triangle'}"></i>${esc(p.msg)}</div>`).join('') : '<div class="issue ok"><i class="ti ti-circle-check"></i>問題はありません</div>';
  const br = x.breaks.length ? x.breaks.map(b => `<span class="chip" style="cursor:default">${esc(b.name)} ${F(b.from)}〜${F(b.to)}</span>`).join(' ') : '<span class="muted">休憩が必要な人はいません（または判定できません）</span>';
  return `<div class="sheet-h"><h3>${Number(ds.slice(8))}日（${wd}）の配置</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    ${probs}
    ${ShiftRules.mergeRules(SH.data.rules).休憩を判定する ? `<div class="section-title" style="margin-top:12px"><i class="ti ti-coffee"></i>休憩の割り当て（参考）</div>
    <div class="chips" style="margin-bottom:12px">${br}</div>` : '<div style="height:12px"></div>'}
    <div class="tbl-wrap" style="margin:0;max-height:none"><table class="tbl dd-tbl"><thead><tr><th>時刻</th><th>児童(推定)</th><th>必要</th><th>保育士</th><th>みなし</th><th>支援員</th><th>全職員</th><th>余裕</th><th>問題</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="note" style="margin-top:8px">必要数＝年齢別の児童数（ルールの人数×登園率）から計算＋1（最低${ShiftRules.mergeRules(SH.data.rules).最低人数}名）。保育従事者＝保育士＋子育て支援員＋みなし保育士（1名まで）。みなし保育士は1名まで保育士の数（半数以上）にも入れ、2人目からは数えません。余裕＝休憩などで抜けられる人数の目安。</div>`;
}

// ---------- 書き出し ----------
function copyShiftForExcel() {
  const lines = SH.data.staff.map(st => SH.ev.days.map(day => cellText((SH.cells[st.id] || {})[day.ds])).join('\t'));
  const done = () => toast(`${SH.data.staff.length}人分をコピーしました（勤務表の1日目のセルに貼り付け）`);
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(lines.join('\n')).then(done).catch(() => fallbackCopy(lines.join('\n'), done));
  else fallbackCopy(lines.join('\n'), done);
}
function downloadShiftCSV() {
  const d = SH.data, ev = SH.ev;
  const workPats = d.patterns.filter(p => p.種別 === '勤務');
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const header = ['職員名', '職種', '担当クラス'].concat(ev.days.map(day => `${day.d}(${WD_S[day.wd]})`), ['休日数', '出勤日数', '土曜休み', '有給'], workPats.map(p => p.記号 + '番'), ['遅番', '労働時間', '常勤換算']);
  const rows = d.staff.map(st => {
    const s = ev.staffSum[st.id];
    return [st.職員名, st.職種名, st.担当クラス].concat(ev.days.map(day => cellText((SH.cells[st.id] || {})[day.ds])),
      [s.off, s.work, s.sat, s.paid], workPats.map(p => s.perPat[p.記号] || 0), [s.late, round1(s.hours), s.fte != null ? s.fte.toFixed(2) : '']).map(q).join(',');
  });
  const foot = [['出勤人数'].concat(['', ''], ev.days.map(day => ev.daySum[day.ds].workers || '')), ['配置人数'].concat(['', ''], ev.days.map(day => ev.daySum[day.ds].placed || ''))]
    .concat(workPats.map(p => [p.記号 + '番', '', ''].concat(ev.days.map(day => ev.daySum[day.ds].perPat[p.記号] || ''))))
    .concat([['判定', '', ''].concat(ev.days.map(day => { const x = ev.daySum[day.ds]; return !x.open ? '' : x.problems.filter(p => p.level === 'error').map(p => p.msg).join(' / ') || '○'; }))])
    .map(r => r.map(q).join(','));
  const csv = '﻿' + [header.map(q).join(',')].concat(rows, [''], foot).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `シフト表_${S.garden}_${SH.month}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
}

// ============================================================
//  個人条件（職員ごと）
// ============================================================
// 職員の個人条件の編集用データ（職員の編集画面と、ルール画面の「くわしく」で使う）
function condState(sid) {
  const c = Object.assign({ 入れる番: [], 固定休: [] }, (sid && (S.boot.conds || {})[sid]) || {});
  // この人だけの「曜日の番」（細かいルール）。作る・直すと、保存のときにルールにも保存する
  const wdr = sid ? ((S.boot.rules || {}).細かいルール || []).filter(r => r.種類 === '曜日の番' && (r.職員 || []).length === 1 && r.職員[0] === sid)
    .map(r => ({ 曜日: (r.曜日 || []).slice(), 番: r.番, レベル: r.レベル || '注意', 無効: !!r.無効 })) : [];
  return { c: JSON.parse(JSON.stringify(c)), c0: JSON.stringify(c), wdr, wdr0: JSON.stringify(wdr) };
}
function openCondSheet(sid) {
  const st = (S.boot.staff || []).find(s => s.id === sid);
  S.sheet = Object.assign({ type: 'cond', sid, name: st ? st.職員名 : '' }, condState(sid));
  render();
}
function condSheetHTML() {
  return `<div class="sheet-h"><h3>${esc(S.sheet.name)} さんの条件</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    ${condFieldsHTML()}
    <button class="btn btn-green btn-block" id="condSave" onclick="saveCondForm()"><i class="ti ti-check"></i>保存</button>`;
}
function condFieldsHTML() {
  const c = S.sheet.c;
  const pats = (S.boot.patterns || []).filter(p => p.種別 === '勤務');
  const num = (id, val, ph) => `<input class="input" id="${id}" type="number" inputmode="numeric" value="${esc(val == null ? '' : val)}" placeholder="${ph || '指定なし'}">`;
  return `<div class="field"><label>入れる番（えらばなければ8時間の番すべて）</label>
      <div class="chips">${pats.map((p, i) => `<button class="chip ${c.入れる番.includes(p.記号) ? 'on' : ''}" onclick="condTogglePat(${i})">${esc(p.記号)}</button>`).join('')}</div>
      <div class="note" style="margin-top:4px">例：調理は「3」だけ、短時間パートは「6(6h)」だけ、遅番ができない人は7・8・9をはずす。</div></div>
    <div class="grid2">
      <div class="field"><label>連勤</label>
        <select class="input" onchange="condEdit(()=>condRunApply(S.sheet.c,this.value))">${condRunOptions(c)}</select></div>
      <div class="field"><label>土曜出勤</label>
        <select class="input" onchange="condEdit(()=>condSatApply(S.sheet.c,this.value))">${condSatOptions(c)}</select></div>
    </div>
    <div class="field"><label>固定休の曜日</label>
      <div class="chips">${WD_S.map((w, i) => `<button class="chip ${c.固定休.includes(i) ? 'on' : ''}" onclick="condEdit(()=>{const a=S.sheet.c.固定休;const k=a.indexOf(${i});k<0?a.push(${i}):a.splice(k,1)})">${w}</button>`).join('')}</div></div>
    <div class="grid2">
      <div class="field"><label>公休数（この人だけ違う場合）</label>${num('c_off', c.公休数, '月の設定どおり')}</div>
      <div class="field"><label>月の労働時間の下限</label>${num('c_hmin', c.月時間下限, '例：126（社保）')}</div>
      <div class="field"><label>月の労働時間の上限</label>${num('c_hmax', c.月時間上限)}</div>
      <div class="field"><label>時給（円）</label>${num('c_wage', c.時給)}</div>
      <div class="field"><label>月の給与の上限（円）</label>${num('c_smax', c.月給与上限, '例：108333（扶養）')}</div>
    </div>
    <div class="note" style="margin-bottom:12px">月の給与の上限は「時給×労働時間」で判定します（扶養内：年130万円÷12＝108,333円）。</div>
    ${condWdrHTML()}
    <div class="field"><label>この人のルール（自由に書けます）</label>
      <textarea class="input" id="c_memo" placeholder="例：&#10;・第2・第4土曜は休み&#10;・子どものお迎えがあるので水曜は17時まで&#10;・4月は0歳クラスに固定">${esc(c.メモ || '')}</textarea>
      <div class="note" style="margin-top:4px">シフト表で名前の横に <i class="ti ti-notes"></i> が付き、その人のマスを選ぶと表示されます（自動作成は読みません。守らせたいことは上の「曜日の番」か、ルール画面の「細かいルール」で作ってください）。</div></div>`;
}
// 連勤の選び方。長い連勤ほど負担が大きいので「上限」だけでなく「なるべく作らない」を選べる
//   連勤上限：これを超えたらエラー（6＝6連勤もOK）／連勤配慮：この日数以上の連勤をなるべく作らない（自動作成で公休を入れて区切る・超えたら注意）
function condRunKey(c) {
  if (Number(c.連勤配慮) === 4) return 's4';
  if (Number(c.連勤配慮) === 5) return 's5';
  const g = Number(((typeof RP !== 'undefined' && RP.r) || S.boot.rules || {}).連勤上限) || 5;
  if (c.連勤上限 !== '' && c.連勤上限 != null && Number(c.連勤上限) !== g) return 'h' + Number(c.連勤上限);   // ふつうと同じ上限は空欄で表示
  return '';
}
function condRunOptions(c) {
  const g = Number(((typeof RP !== 'undefined' && RP.r) || S.boot.rules || {}).連勤上限) || 5;
  const key = condRunKey(c || {});
  const opts = [['', '']];   // 空欄＝指定なし（5連勤まで）
  if (g < 6) opts.push(['h6', '6連勤もOK']);
  opts.push(['s4', '連勤は避けたい']);
  if (key === 's5') opts.push(['s5', '5連勤以上はなるべく作らない（以前の設定）']);
  if (key && !opts.some(o => o[0] === key)) opts.push([key, `${key.slice(1)}連勤まで`]);
  return opts.map(([v, l]) => `<option value="${v}" ${v === key ? 'selected' : ''}>${l}</option>`).join('');
}
function condRunApply(c, key) {
  delete c.連勤上限; delete c.連勤配慮;
  if (key[0] === 'h') c.連勤上限 = Number(key.slice(1));
  if (key[0] === 's') c.連勤配慮 = Number(key.slice(1));
}
// 土曜出勤：気持ちの強さで選ぶ。'off' は固定休の土曜と同じ。多め・少なめは自動作成で土曜の休みの入れ方を変える
const SAT_OPTS = [['', ''], ['多め', '土曜出勤OK（多めでもよい）'], ['少なめ', '土曜はなるべく休みたい'], ['off', '土曜は毎週休み']];
function condSatKey(c) { return (c.固定休 || []).includes(6) ? 'off' : (c.土曜出勤 || ''); }
function condSatOptions(c) { const k = condSatKey(c); return SAT_OPTS.map(([v, l]) => `<option value="${v}" ${v === k ? 'selected' : ''}>${l}</option>`).join(''); }
function condSatApply(c, key) {
  c.固定休 = (c.固定休 || []).filter(d => d !== 6);
  delete c.土曜出勤;
  if (key === 'off') c.固定休.push(6);
  else if (key) c.土曜出勤 = key;
}
function condSatLabel(c) { const k = condSatKey(c); return k ? (SAT_OPTS.find(o => o[0] === k) || [])[1] : ''; }
function condRunLabel(c) {
  const k = condRunKey(c);
  return k === 's4' ? '連勤は避けたい' : k === 's5' ? '5連勤以上はなるべく作らない' : k === 'h6' ? '6連勤もOK' : k ? k.slice(1) + '連勤まで' : '';
}
function readCondForm() {
  const c = S.sheet.c;
  const v = id => { const el = document.getElementById(id); return el && el.value !== '' ? Number(el.value) : ''; };
  c.公休数 = v('c_off'); c.月時間下限 = v('c_hmin'); c.月時間上限 = v('c_hmax'); c.時給 = v('c_wage'); c.月給与上限 = v('c_smax');
  const memo = document.getElementById('c_memo'); if (memo) c.メモ = memo.value.trim();
  Object.keys(c).forEach(k => { if (c[k] === '') delete c[k]; });
  return c;
}
function condWdrHTML() {
  const l = S.sheet.wdr, pats = (S.boot.patterns || []).filter(p => p.種別 === '勤務').map(p => p.記号);
  const other = ((S.boot.rules || {}).細かいルール || []).filter(r => r.種類 === '曜日の番' && (r.職員 || []).length > 1 && r.職員.includes(S.sheet.sid)).length;
  return `<div class="field"><label>曜日の番（自動作成に反映）</label>
    ${l.map((r, i) => `<div class="wdr-row"><span class="chips">${WD_S.map((w, k) => `<button class="chip chip-xs ${r.曜日.includes(k) ? 'on' : ''}" onclick="condEdit(()=>{const a=S.sheet.wdr[${i}].曜日;const j=a.indexOf(${k});j<0?a.push(${k}):a.splice(j,1)})">${w}</button>`).join('')}</span>
      は <select class="input wdr-s" onchange="S.sheet.wdr[${i}].番=this.value">${pats.map(p => `<option value="${esc(p)}" ${String(p) === String(r.番) ? 'selected' : ''}>${esc(p)}番</option>`).join('')}</select>
      <select class="input wdr-s" onchange="S.sheet.wdr[${i}].レベル=this.value"><option value="注意" ${r.レベル !== '必須' ? 'selected' : ''}>できれば</option><option value="必須" ${r.レベル === '必須' ? 'selected' : ''}>必ず</option></select>
      <button class="icon-btn" title="消す" onclick="condEdit(()=>S.sheet.wdr.splice(${i},1))"><i class="ti ti-trash"></i></button></div>`).join('')}
    <button class="btn btn-ghost btn-sm" onclick="condEdit(()=>S.sheet.wdr.push({曜日:[],番:'${esc(pats[0] || '1')}',レベル:'注意'}))"><i class="ti ti-plus"></i>曜日の番を追加</button>
    <div class="note" style="margin-top:4px">例：月・火・水は5番、木・金は3番。「できれば」は配置基準が足りない日は別の番になることがあります。ルール画面の「細かいルール」にも同じものが出ます。${other ? `ほかの人と一緒に作った曜日の番が${other}件あります（ルール画面で直せます）。` : ''}</div></div>`;
}
function condEdit(fn) { if (S.sheet.type === 'staff') syncStaffForm(); readCondForm(); fn(); render(); }
function condTogglePat(i) {
  const sym = (S.boot.patterns || []).filter(p => p.種別 === '勤務')[i].記号;
  condEdit(() => { const a = S.sheet.c.入れる番; const k = a.indexOf(sym); k < 0 ? a.push(sym) : a.splice(k, 1); });
}
async function saveCondForm() {
  const c = readCondForm();
  document.getElementById('condSave').disabled = true;
  try {
    await saveCondData(S.sheet.sid, c, S.sheet.wdr, S.sheet.wdr0, true);
    S.sheet = null; toast('条件を保存しました');
  } catch (e) { handleError(e); }
  render();
}
// 個人条件を保存。曜日の番が変わっていれば、ルール（細かいルール）にも保存
async function saveCondData(sid, c, wdrAll, wdr0, saveC) {
    if (saveC) await ShiftAPI.saveCond(sid, c);
    const wdr = (wdrAll || []).filter(r => r.曜日.length);
    if (JSON.stringify(wdr) !== wdr0) {
      const r = ShiftRules.mergeRules(S.boot.rules);
      r.細かいルール = (r.細かいルール || []).filter(x => !(x.種類 === '曜日の番' && (x.職員 || []).length === 1 && x.職員[0] === sid))
        .concat(wdr.map(x => ({ 種類: '曜日の番', 職員: [sid], 曜日: x.曜日.slice().sort(), 番: x.番, レベル: x.レベル || '注意', 無効: !!x.無効 })));
      await ShiftAPI.saveRules(S.garden, r);
      S.boot.rules = r;
      if (SH.data) SH.data.rules = Object.assign({}, SH.data.rules || {}, { 細かいルール: r.細かいルール });
      if (typeof RP !== 'undefined' && RP.r) RP.r.細かいルール = JSON.parse(JSON.stringify(r.細かいルール));
    }
    (S.boot.conds = S.boot.conds || {})[sid] = c;
    if (SH.data) { (SH.data.conds = SH.data.conds || {})[sid] = c; reEval(); }
}

// ルールメモ（自由記述）をシフト表の上に出す
function mainSymKey() { return 'shift_mainsyms_' + S.garden; }
function mainSymList(rr) {
  try { const v = JSON.parse(localStorage.getItem(mainSymKey()) || 'null'); if (Array.isArray(v)) return v.map(String); } catch (e) {}
  // ルール画面と同じルール（S.boot.rules）も見る
  const combos = (rr.番の組み方 || []).concat(ShiftRules.mergeRules((S.boot || {}).rules || {}).番の組み方 || []);
  return [String(rr.早番.番), String(rr.遅番.平日)].concat(combos.filter(x => x.曜日 !== '土曜' && (Number(x.優先) || 1) === 1).map(x => String(x.番)));
}
function toggleMainSym(sym) {
  const l = mainSymList(ShiftRules.mergeRules(SH.data.rules || {}));
  const i = l.indexOf(String(sym)); i < 0 ? l.push(String(sym)) : l.splice(i, 1);
  localStorage.setItem(mainSymKey(), JSON.stringify(l));
  render();
}
// ---------- 表と表の間の空白の行・シフト時間表（番の時間と記号の意味） ----------
function spacerRow(n) { return `<tr class="sp-row"><td colspan="${n}"></td></tr>`; }
const KIND_LABEL = { 公休: '休み', 希望休: '休み希望', 有給: '有給', 半休: '半休', 特別休暇: '夏季休暇' };
function legendRowHTML(n) {
  const pats = (SH.data.patterns || []);
  const work = pats.filter(p => p.種別 === '勤務');
  const rest = pats.filter(p => p.種別 !== '勤務');
  const t = v => String(v || '').replace(/^0(\d):/, '$1:');
  const open = localStorage.getItem('shift_legend_closed') !== '1';
  return `<tr class="legend-row"><td colspan="${n}"><details class="legend-in" ${open ? 'open' : ''} ontoggle="localStorage.setItem('shift_legend_closed', this.open ? '0' : '1')">
    <summary><i class="ti ti-clock"></i>シフト時間表<span class="fold-hint"><span class="when-open">たたむ</span><span class="when-closed">ひらく</span><i class="ti ti-chevron-down"></i></span></summary>
    <div class="legend-grid">${work.map(p => `<div class="lg-item"><b>${esc(p.記号)}</b><span>${esc(t(p.開始))}〜${esc(t(p.終了))}</span></div>`).join('')}
      ${rest.map(p => `<div class="lg-item lg-rest"><b>${esc(p.記号)}</b><span>${esc(KIND_LABEL[p.種別] || p.種別)}</span></div>`).join('')}
      ${colorLabels().map(x => `<div class="lg-item lg-color"><b style="background:${esc(x.色)}"></b><span>${esc(x.名前)}</span></div>`).join('')}</div>
  </details></td></tr>`;
}

// ---------- 印刷（A4横1枚。右の集計と下の人数確認は入れない） ----------
function printShift() {
  if (SH.sel || SH.evDay) { SH.sel = null; SH.selEnd = null; SH.evDay = null; render(); }
  const wrap = document.querySelector('.sh-wrap'), tbl = wrap && wrap.querySelector('.sh-tbl'); if (!tbl) return;
  const det = tbl.querySelector('.legend-in'), wasOpen = det ? det.open : false;
  const memo = localStorage.getItem('shift_legend_closed');
  if (det) det.open = true;
  // 大きさをはかる（集計の列は入れない）
  const head = tbl.querySelector('thead tr');
  let w = 0; [...head.children].forEach(th => { if (!th.classList.contains('sum-h')) w += th.getBoundingClientRect().width; });
  const lg = tbl.querySelector('tr.legend-row'), top = tbl.getBoundingClientRect().top;
  const h = lg ? lg.getBoundingClientRect().bottom - top : tbl.getBoundingClientRect().height;
  if (det) w = Math.max(w, det.getBoundingClientRect().width);
  // 印刷用に写しを作る
  const area = document.createElement('div'); area.id = 'printArea';
  const c = tbl.cloneNode(true);
  c.querySelectorAll('.sum, .sum-h, td.sum-first, td.sg-lbl, tr.foot, .ghost, .req-dot').forEach(e => e.remove());
  // 日付の下の判定（○・!・✕）は画面だけ。印刷には出さない
  c.querySelectorAll('thead .st-e, thead .st-w, thead .st-o').forEach(e => { const b = e.previousSibling; if (b && b.nodeName === 'BR') b.remove(); e.remove(); });
  const sp = c.querySelectorAll('tr.sp-row'); if (sp.length > 1) sp[sp.length - 1].remove();
  c.querySelectorAll('.sel, .insel, .ev-sel').forEach(e => e.classList.remove('sel', 'insel', 'ev-sel'));
  c.querySelectorAll('details').forEach(d => d.open = true);
  area.appendChild(c);
  if (det) det.open = wasOpen;
  if (memo == null) localStorage.removeItem('shift_legend_closed'); else localStorage.setItem('shift_legend_closed', memo);
  // A4横・余白 上30mm／左右下3mm → 印刷できる範囲は 291×177mm ＝ 約1099×668px。
  // 列の幅の比率は画面のまま、表全体を同じ割合で拡大・縮小して収める（左右中央）。
  // 縦に余ったときだけ、余った分を職員の行に分けて高くする
  const PW = 1092, PH = 660;
  const z = Math.min(PW / w, PH / h);
  c.style.zoom = z.toFixed(4);
  c.style.width = Math.floor(w) + 'px';
  const rowsO = [...tbl.querySelectorAll('tbody tr')].filter(r => r.querySelector('.name-cell'));
  const rowsC = [...c.querySelectorAll('tbody tr')].filter(r => r.querySelector('.name-cell'));
  const extra = PH / z - h;
  if (extra > 0 && rowsC.length) rowsC.forEach((r, i) => { const hh = rowsO[i] ? rowsO[i].getBoundingClientRect().height : 28; r.style.height = (hh + extra / rowsC.length).toFixed(1) + 'px'; });
  openPrintArea(area);
}
function openPrintArea(area) {
  document.body.appendChild(area);
  document.body.classList.add('print-shift');
  const done = () => { document.body.classList.remove('print-shift'); area.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => { window.print(); setTimeout(done, 500); }, 50);
}

// 「印刷」ボタン：何を印刷するかを選ぶ
function openPrintSheet() { S.sheet = { type: 'shprint' }; render(); }
function printSheetHTML() {
  const mm = Number(String(SH.month).split('-')[1]);
  return `<div class="sheet-h"><h3>${mm}月の印刷</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="note" style="margin-bottom:10px">印刷するものを選んでください。どちらもA4横1枚です。</div>
    <div class="vw-row" onclick="closeSheet();printShift()"><i class="ti ti-calendar"></i><span style="flex:1"><b>シフト表</b><br><span class="muted">シフトとシフト時間表</span></span><span class="btn btn-ghost btn-sm"><i class="ti ti-printer"></i>印刷</span></div>
    <div class="vw-row" onclick="closeSheet();printOvertime()"><i class="ti ti-clock"></i><span style="flex:1"><b>延長・相殺表</b><br><span class="muted">手書き用の空の表（1マス30分）。職員はシフト表と同じ順番・色で出ます</span></span><span class="btn btn-ghost btn-sm"><i class="ti ti-printer"></i>印刷</span></div>`;
}

// ---------- 延長・相殺表（手書き用。1人2行 × 19マス、1マス30分） ----------
const OT_COLS = 19;
function overtimeArea() {
  const list = SH.data.staff, mm = Number(String(SH.month).split('-')[1]);
  // 印刷できる高さ 660px に収まるように、1行の高さを人数から決める
  const rh = Math.min(26, Math.floor((652 - 34) / (list.length * 2) * 10) / 10);
  const fs = Math.min(13, rh * 0.72), blank = '<td class="ot-c"></td>'.repeat(OT_COLS);
  const rows = list.map((st, i) => {
    const col = classColor(st.担当クラス, SH.data.rules) || '#FFFFFF';
    const end = i === list.length - 1 || boundaryAfter(list, i, SH.data.rules) ? ' ot-end' : '';
    const part = st.雇用形態 === 'パート' ? '<br>（パート）' : '';
    return `<tr style="background:${esc(col)}"><td class="ot-n${end}" rowspan="2">${esc(st.職員名)}${part}</td><td class="ot-k ot-ex">延長</td>${blank}</tr>
      <tr class="ot-b${end}" style="background:${esc(col)}"><td class="ot-k">相殺</td>${blank}</tr>`;
  }).join('');
  const area = document.createElement('div'); area.id = 'printArea';
  area.innerHTML = `<table class="ot-tbl" style="--rh:${rh}px;font-size:${fs.toFixed(1)}px"><colgroup><col style="width:112px"><col style="width:44px">${'<col>'.repeat(OT_COLS)}</colgroup>
    <thead><tr><th colspan="${OT_COLS + 2}"><div class="ot-h"><span class="ot-t">延 長 相 殺 表　（${mm}月）</span><span class="ot-r">※ 1マス30分単位　※日付を記入</span></div></th></tr></thead><tbody>${rows}</tbody></table>`;
  return area;
}
function printOvertime() { if (SH.data && SH.data.staff.length) openPrintArea(overtimeArea()); }

// ---------- まとめ表示（表の左に、クラスなどでまとめた列） ----------
// ルールJSON「まとめ表示」{ 使う: true, グループ: [{ id, 名前（改行可）, 色, 職員: [職員id] }] }
// 表の並び順（職員タブの並べ替え）で、同じグループの人が続いていれば1つのマスにまとめる
function groupConf() { const g = curRules().まとめ表示; return g && Array.isArray(g.グループ) ? g : { 使う: false, グループ: [] }; }
function groupCells(staff) {
  const g = groupConf(); if (!g.使う || !g.グループ.length) return null;
  const of = {}; g.グループ.forEach(x => (x.職員 || []).forEach(id => of[id] = x));
  const byId = {}; staff.forEach(s => byId[s.id] = s);
  const out = []; let i = 0;
  while (i < staff.length) {
    const grp = of[staff[i].id] || null; let j = i + 1;
    while (j < staff.length && (of[staff[j].id] || null) === grp) j++;
    out[i] = grp
      ? `<td class="sticky grp-cell" rowspan="${j - i}" style="background:${esc(grp.色)};color:${textOn(grp.色)}"><div>${esc(groupLabel(grp, byId))}</div></td>`
      : `<td class="sticky grp-cell grp-none" rowspan="${j - i}"></td>`;
    i = j;
  }
  return out;
}
// 表示する文字が空なら、入っている職員の担当クラス（職員の編集の「担当クラス」）を並べる
function groupLabel(grp, byId) {
  if (String(grp.名前 || '').trim()) return grp.名前;
  const l = []; (grp.職員 || []).forEach(id => { const c = String((byId[id] || {}).担当クラス || '').trim(); if (c && !l.includes(c)) l.push(c); });
  return l.join('\n');
}
function openGroupSheet() { S.sheet = { type: 'groups', g: JSON.parse(JSON.stringify(groupConf())) }; if (!S.sheet.g.グループ.length) S.sheet.g.使う = true; render(); }
function groupFromClasses() {
  const staff = SH.data.staff, out = []; let cur = null;
  staff.forEach((st, i) => {
    if (!cur) { cur = { id: 'g' + Date.now().toString(36) + i, 名前: '', 色: classColor(st.担当クラス, SH.data.rules) || '#E8E4DA', 職員: [], cls: [] }; out.push(cur); }
    cur.職員.push(st.id);
    const c = String(st.担当クラス || '').trim(); if (c && !cur.cls.includes(c)) cur.cls.push(c);
    if (boundaryAfter(staff, i, SH.data.rules)) cur = null;
  });
  const keep = out.filter(x => x.cls.length);
  keep.forEach(x => { x.名前 = ''; delete x.cls; });   // 文字は空＝担当クラス名を自動で出す
  return keep;   // クラスのない人（園長など）は空白のまま
}
function groupSheetHTML() {
  const g = S.sheet.g, staff = SH.data.staff;
  const owner = {}; g.グループ.forEach((x, gi) => (x.職員 || []).forEach(id => owner[id] = gi));
  const card = (x, gi) => `<div class="grp-edit">
      <div class="cl-row"><input type="color" class="cl-color" value="${esc(x.色)}" oninput="S.sheet.g.グループ[${gi}].色=this.value;this.closest('.grp-edit').querySelector('.grp-prev').style.background=this.value">
        <textarea class="input grp-name" rows="2" placeholder="空のときは担当クラス名が出ます（自由に書きかえ・改行もできます）" oninput="S.sheet.g.グループ[${gi}].名前=this.value" onchange="render()">${esc(x.名前)}</textarea>
        <span class="grp-prev" style="background:${esc(x.色)};color:${textOn(x.色)}"><div>${esc(groupLabel(x, Object.fromEntries(staff.map(s => [s.id, s]))))}</div></span>
        <button class="icon-btn" title="このまとまりを消す" onclick="S.sheet.g.グループ.splice(${gi},1);render()"><i class="ti ti-trash"></i></button></div>
      <div class="grp-members">${staff.map(st => { const o = owner[st.id]; return `<button class="chip grp-chip ${o === gi ? 'on' : o != null ? 'other' : ''}" onclick="groupToggle(${gi},'${st.id}')" title="${o != null && o !== gi ? 'ほかのまとまりに入っています（押すとこちらへ移します）' : ''}">${esc(st.職員名)}</button>`; }).join('')}</div>
    </div>`;
  return `<div class="sheet-h"><h3>まとめ表示</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="note" style="margin-bottom:10px">シフト表の左に、クラスなどでまとめた列を出します。まとまりごとに、表示する文字・色・入る職員を自由に決められます。表示する文字を空にしておくと、入っている職員の「担当クラス」（職員の編集）が出ます。表の並び順で続いている人は1つのマスにまとまります（並び順は職員タブの「並べ替え」）。どこにも入れない人の左は空白になります。</div>
    <label class="rp-check" style="margin-bottom:10px"><input type="checkbox" ${g.使う ? 'checked' : ''} onchange="S.sheet.g.使う=this.checked">シフト表にまとめの列を出す</label>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
      <button class="btn btn-ghost btn-sm" onclick="if(!S.sheet.g.グループ.length||confirm('今のまとまりを消して、クラス（職員タブの境界線）から作り直しますか？')){S.sheet.g.グループ=groupFromClasses();render()}"><i class="ti ti-wand"></i>クラスから作る</button>
      <button class="btn btn-ghost btn-sm" onclick="S.sheet.g.グループ.push({id:'g'+Date.now().toString(36),名前:'',色:'#E8E4DA',職員:[]});render()"><i class="ti ti-plus"></i>まとまりを追加</button></div>
    ${g.グループ.map(card).join('') || '<div class="empty">まだありません。「クラスから作る」か「まとまりを追加」を押してください</div>'}
    <button class="btn btn-green btn-block" style="margin-top:12px" onclick="saveGroups()"><i class="ti ti-check"></i>保存</button>`;
}
function groupToggle(gi, sid) {
  const l = S.sheet.g.グループ, x = l[gi], had = (x.職員 || []).includes(sid);
  l.forEach(y => y.職員 = (y.職員 || []).filter(id => id !== sid));
  if (!had) x.職員.push(sid);
  render();
}
async function saveGroups() {
  const g = S.sheet.g;
  const v = { 使う: !!g.使う, グループ: g.グループ.map(x => ({ id: x.id, 名前: String(x.名前 || '').replace(/\r/g, '').trim().slice(0, 40), 色: x.色, 職員: x.職員 || [] })).filter(x => x.名前 || x.職員.length) };
  S.sheet = null;
  await saveRulesPatch({ まとめ表示: v }, 'まとめ表示を保存しました');
}

// ---------- マスの色（研修・行事の担当など） ----------
// ルールJSON「色ラベル」[{id, 名前, 色}]、「マス色」{ 'YYYY-MM': { 職員id: { '13'（日）: ラベルid } } }。押したらすぐ保存（行事と同じ）
const COLOR_LABEL_DEFAULT = [
  { id: 'c1', 名前: '研修', 色: '#F08BC0' },
  { id: 'c2', 名前: '行事の担当', 色: '#7CCFF0' },
  { id: 'c3', 名前: 'ほかの園へ応援', 色: '#F5C26B' },
];
function colorLabels() { const l = curRules().色ラベル; return Array.isArray(l) ? l : COLOR_LABEL_DEFAULT; }
function cellColorOf(sid, ds) {
  const id = ((((curRules().マス色 || {})[String(ds).slice(0, 7)]) || {})[sid] || {})[String(Number(String(ds).slice(8)))];
  if (!id) return null;
  if (/^#[0-9a-f]{6}$/i.test(id)) return { id, 名前: '', 色: id };   // 自由に選んだ色（色そのものを保存）
  return colorLabels().find(x => x.id === id) || null;
}
// 色だけのボタン：クラスの色（この園の職員のクラス）＋ 自由に選んだ色の履歴（ルールJSON「マス色の履歴」、新しい順に最大10）
function swatchColors() {
  const names = {};   // 色 → クラス名
  (SH.data.staff || []).forEach(s => { const c = (classColor(s.担当クラス, curRules()) || '').toUpperCase(); if (c) (names[c] = names[c] || new Set()).add(s.担当クラス); });
  const cls = Object.keys(names);
  const hist = (curRules().マス色の履歴 || []).map(c => c.toUpperCase()).filter(c => !cls.includes(c));
  return { cls, hist, names };
}
// 背景の色に合わせて、読みやすい文字の色（白か濃い茶）
function textOn(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || '')); if (!m) return '#2E2A26';
  const [r, g, b] = [m[1], m[2], m[3]].map(x => parseInt(x, 16));
  return (r * 299 + g * 587 + b * 114) / 1000 < 140 ? '#FFFFFF' : '#2E2A26';
}
function colorPaletteBtns() {
  const cells = selRange();
  return colorLabels().map(x => { const on = cells.length && cells.every(c => (cellColorOf(c.sid, c.ds) || {}).id === x.id);
    return `<button class="pal-btn pal-color ${on ? 'on' : ''}" style="background:${esc(x.色)};color:${textOn(x.色)}" onclick="setCellColor('${esc(x.id)}')" title="選んだマスを「${esc(x.名前)}」の色にする（もう一度押すと外す）">${esc(x.名前)}</button>`; }).join('')
    + (() => {
      const { cls, hist, names } = swatchColors();
      const sw = (c, t) => { const on = cells.length && cells.every(x => String((cellColorOf(x.sid, x.ds) || {}).id || '').toUpperCase() === c);
        return `<button class="pal-sw ${on ? 'on' : ''}" style="background:${c}" onclick="setCellColor('${c}')" title="${t}（もう一度押すと外す）"></button>`; };
      return `<span class="pal-sep"></span>${cls.map(c => sw(c, [...names[c]].join('・') + 'の色')).join('')}${hist.map(c => sw(c, '前に選んだ色')).join('')}
        <label class="pal-sw pal-sw-add" title="好きな色を選ぶ（選んだ色は次から並びます）"><i class="ti ti-plus"></i><input type="color" value="#FFD6A5" onchange="pickCellColor(this.value)"></label>`;
    })()
    + `<button class="pal-btn pal-clear" onclick="setCellColor('')" title="選んだマスの色を消す"><i class="ti ti-droplet-off"></i></button>`;
}
async function pickCellColor(hex) {
  hex = String(hex || '').toUpperCase(); if (!/^#[0-9A-F]{6}$/.test(hex)) return;
  const { cls } = swatchColors();
  const hist = cls.includes(hex) ? (curRules().マス色の履歴 || []) : [hex].concat((curRules().マス色の履歴 || []).filter(c => c.toUpperCase() !== hex)).slice(0, 10);
  await setCellColor(hex, { マス色の履歴: hist });
}
async function setCellColor(id, extra) {
  const cells = selRange(); if (!cells.length) return;
  const all = JSON.parse(JSON.stringify(curRules().マス色 || {}));
  const ym = SH.month, m = all[ym] = all[ym] || {};
  const same = c => String((cellColorOf(c.sid, c.ds) || {}).id || '').toUpperCase() === String(id).toUpperCase();
  const off = id && !extra && cells.every(same);   // 全部その色なら外す
  cells.forEach(({ sid, ds }) => {
    const d = String(Number(ds.slice(8)));
    m[sid] = m[sid] || {};
    if (id && !off) m[sid][d] = id; else delete m[sid][d];
    if (!Object.keys(m[sid]).length) delete m[sid];
  });
  if (!Object.keys(m).length) delete all[ym];
  // 1年より前の月の色は消す（設定が大きくなりすぎないように）
  const [y, mo] = ym.split('-').map(Number), limit = `${y - 1}-${String(mo).padStart(2, '0')}`;
  Object.keys(all).forEach(k => { if (k < limit) delete all[k]; });
  const lab = colorLabels().find(x => x.id === id);
  await saveRulesPatch(Object.assign({ マス色: all }, extra || {}), !id || off ? '色を消しました' : lab ? `「${lab.名前}」の色にしました` : '色を付けました');
}
function openColorLabels() { openPalEdit('color'); }
// ---------- ボタンの編集（番・行事・色・調整をまとめて） ----------
const ADJ_DEFAULT = [-2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2];
const ADJ_ALL = [-4, -3.5, -3, -2.5, -2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];
function adjButtons() { const l = curRules().調整ボタン; return Array.isArray(l) && l.length ? l.slice().sort((a, b) => a - b) : ADJ_DEFAULT; }
function adjLabel(v) { return v > 0 ? '+' + v : '−' + (-v); }
function openPalEdit(focus) {
  S.sheet = { type: 'paledit', focus: focus || '', ev: eventButtons().slice(), col: JSON.parse(JSON.stringify(colorLabels())), adj: adjButtons().slice() };
  render();
  if (focus) setTimeout(() => { const el = document.getElementById('pe-' + focus); if (el) el.scrollIntoView({ block: 'start' }); }, 0);
}
function palPatternOpen(id) {
  if (SH.dirty) { toast('番を変える前に、シフトを保存してください'); return; }
  openPatternSheet(id);
}
function palEditHTML() {
  const x = S.sheet, pats = (SH.data && SH.data.patterns) || S.boot.patterns || [];
  const t = v => String(v || '').replace(/^0(\d):/, '$1:');
  const head = (id, icon, title) => `<div class="section-title pe-title" id="pe-${id}"><i class="ti ${icon}"></i>${title}</div>`;
  return `<div class="sheet-h"><h3>ボタンの編集</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="note">シフト表でマスを選んだときに出るボタンを、ここでまとめて変えられます。</div>
    ${head('pat', 'ti-clock', '勤務・休みの番')}
    <div class="note">押すと、時間などを変えられます（設定タブの「勤務パターン」と同じです）。</div>
    <div class="pe-pats">${pats.map(p => `<button class="pal-btn ${p.種別 !== '勤務' ? 'pal-off' : ''}" onclick="palPatternOpen('${esc(p.id)}')" title="${esc(p.開始 ? t(p.開始) + '〜' + t(p.終了) : p.種別)}"><b>${esc(p.記号)}</b><small>${esc(p.開始 ? t(p.開始) + '〜' + t(p.終了) : KIND_LABEL[p.種別] || p.種別)}</small></button>`).join('')}</div>
    <button class="btn btn-ghost btn-sm" style="margin-top:8px" onclick="palPatternOpen('')"><i class="ti ti-plus"></i>勤務パターンを追加</button>
    ${head('ev', 'ti-calendar-event', '行事のボタン')}
    ${x.ev.map((n, i) => `<div class="cl-row"><input class="input" value="${esc(n)}" maxlength="20" placeholder="行事の名前" oninput="S.sheet.ev[${i}]=this.value"><button class="icon-btn" title="このボタンを消す（入れた行事は消えません）" onclick="S.sheet.ev.splice(${i},1);render()"><i class="ti ti-trash"></i></button></div>`).join('')}
    <button class="btn btn-ghost btn-sm" onclick="S.sheet.ev.push('');render()"><i class="ti ti-plus"></i>行事のボタンを追加</button>
    ${head('color', 'ti-palette', '色の項目')}
    ${x.col.map((c, i) => `<div class="cl-row"><input type="color" class="cl-color" value="${esc(c.色)}" oninput="S.sheet.col[${i}].色=this.value"><input class="input" value="${esc(c.名前)}" maxlength="20" placeholder="項目の名前" oninput="S.sheet.col[${i}].名前=this.value"><button class="icon-btn" title="この項目を消す（この色を付けたマスの色も消えます）" onclick="S.sheet.col.splice(${i},1);render()"><i class="ti ti-trash"></i></button></div>`).join('')}
    <button class="btn btn-ghost btn-sm" onclick="S.sheet.col.push({id:'c'+Date.now().toString(36),名前:'',色:'#F5C26B'});render()"><i class="ti ti-plus"></i>色の項目を追加</button>
    ${head('adj', 'ti-adjustments-horizontal', '調整のボタン')}
    <div class="note">出したいボタンを選んでください（時間をのばす・へらす）。</div>
    <div class="pe-adj">${ADJ_ALL.map(v => `<button class="chip ${x.adj.includes(v) ? 'on' : ''}" onclick="palAdjToggle(${v})">${adjLabel(v)}</button>`).join('')}</div>
    <div style="height:12px"></div>
    <button class="btn btn-green btn-block pe-save" onclick="savePalEdit()"><i class="ti ti-check"></i>保存</button>`;
}
function palAdjToggle(v) { const l = S.sheet.adj, i = l.indexOf(v); if (i >= 0) l.splice(i, 1); else l.push(v); render(); }
async function savePalEdit() {
  const x = S.sheet;
  const ev = [...new Set(x.ev.map(n => String(n || '').trim()).filter(Boolean))];
  const col = x.col.map(c => ({ id: c.id, 名前: String(c.名前 || '').trim(), 色: c.色 })).filter(c => c.名前);
  const adj = x.adj.slice().sort((a, b) => a - b);
  if (!adj.length) { toast('調整のボタンを1つ以上選んでください'); return; }
  S.sheet = null;
  await saveRulesPatch({ 行事ボタン: ev, 色ラベル: col, 調整ボタン: adj }, 'ボタンを保存しました');
}
function colorLabelSheetHTML() {
  const l = S.sheet.list;
  return `<div class="sheet-h"><h3>マスの色の項目</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="note" style="margin-bottom:10px">研修・行事の担当・ほかの園への応援など、マスに付ける色の項目です。名前と色を決めて保存すると、シフト表のマスを選んだときの「色」の欄に並びます。</div>
    ${l.map((x, i) => `<div class="cl-row"><input type="color" class="cl-color" value="${esc(x.色)}" oninput="S.sheet.list[${i}].色=this.value"><input class="input" value="${esc(x.名前)}" maxlength="20" placeholder="項目の名前" oninput="S.sheet.list[${i}].名前=this.value"><button class="icon-btn" title="この項目を消す" onclick="S.sheet.list.splice(${i},1);render()"><i class="ti ti-trash"></i></button></div>`).join('')}
    <button class="btn btn-ghost btn-sm" style="margin:4px 0 12px" onclick="S.sheet.list.push({id:'c'+Date.now().toString(36),名前:'',色:'#F5C26B'});render()"><i class="ti ti-plus"></i>項目を追加</button>
    <div class="note" style="margin-bottom:10px">項目を消すと、その色を付けたマスの色も消えます。</div>
    <button class="btn btn-green btn-block" onclick="saveColorLabels()"><i class="ti ti-check"></i>保存</button>`;
}
async function saveColorLabels() {
  const l = S.sheet.list.map(x => ({ id: x.id, 名前: String(x.名前 || '').trim(), 色: x.色 })).filter(x => x.名前);
  S.sheet = null;
  await saveRulesPatch({ 色ラベル: l }, '色の項目を保存しました');
}

function ruleMemoHTML() {
  const memo = ((SH.data && SH.data.rules && SH.data.rules.ルールメモ) || '').trim();
  const people = SH.data.staff.map(s => ({ s, m: (((SH.data.conds || {})[s.id] || {}).メモ || '').trim() })).filter(x => x.m);
  if (!memo && !people.length) return '';
  const closed = localStorage.getItem('shift_memo_closed') === '1';
  return `<details class="rule-memo" ${closed ? '' : 'open'} ontoggle="localStorage.setItem('shift_memo_closed', this.open ? '0' : '1')">
    <summary><i class="ti ti-notes"></i>文章で書いたルールも確認してください（園${memo ? '1件' : 'なし'}・個人${people.length}人）<span class="fold-hint"><span class="when-open">たたむ</span><span class="when-closed">ひらく</span><i class="ti ti-chevron-down"></i></span></summary>
    <div class="rule-memo-cols">
      ${memo ? `<div><div class="rule-memo-h">この園のルール</div><div class="rule-memo-text">${esc(memo)}</div></div>` : ''}
      ${people.length ? `<div><div class="rule-memo-h">個人のルール</div>${people.map(x => `<div class="rule-memo-p"><b>${esc(x.s.職員名)}</b><div class="rule-memo-text">${esc(x.m)}</div></div>`).join('')}</div>` : ''}
    </div></details>`;
}

// 土曜日の列の色：付ける／付けない（端末ごとに保存。日付の見出しの色は残す）
// 入力したあとのカーソルの動き（この端末に保存）：'right' = 右（次の日）、'down' = 下（次の人）
function moveDir() { return localStorage.getItem('shift_move_dir') === 'down' ? 'down' : 'right'; }
function setMoveDir(v) { localStorage.setItem('shift_move_dir', v); render(); toast(v === 'down' ? '入力したら下（次の人）へ進みます' : '入力したら右（次の日）へ進みます'); }
function advanceSel() { if (moveDir() === 'down') moveSel(1, 0); else moveSel(0, 1); }
function satColorOn() { return localStorage.getItem('shift_sat_color') !== '0'; }
function setSatColor(on) { localStorage.setItem('shift_sat_color', on ? '1' : '0'); render(); }

// ---------- 行事（日付の下の行。サンプルの勤務表の「行事」の行と同じく縦書き） ----------
// ルールJSON「行事」{ 'YYYY-MM-DD': '管理者会議\n避難訓練' }（改行で複数）、「行事ボタン」[よく使う行事名]
const EVENT_BTN_DEFAULT = ['管理者会議', '全体会議', '避難訓練', '救命講習'];
function curRules() { return (SH.data && SH.data.rules) || S.boot.rules || {}; }
function eventMap() { return curRules().行事 || {}; }
function eventButtons() { const b = curRules().行事ボタン; return Array.isArray(b) ? b : EVENT_BTN_DEFAULT; }
function eventLines(v) { return String(v || '').split('\n').map(x => x.trim()).filter(Boolean); }
async function saveRulesPatch(patch, msg) {
  const old = {}; Object.keys(patch).forEach(k => old[k] = curRules()[k]);
  const put = p => {
    if (SH.data) SH.data.rules = Object.assign({}, SH.data.rules || {}, p);
    S.boot.rules = Object.assign({}, S.boot.rules || {}, p);
    if (typeof RP !== 'undefined' && RP.r) Object.assign(RP.r, p);
  };
  put(patch); render();
  try {
    const r = Object.assign(ShiftRules.mergeRules(S.boot.rules), patch);
    await ShiftAPI.saveRules(S.garden, r);
    if (msg) toast(msg);
  } catch (e) { put(old); render(); handleError(e); }
}
function eventRowHTML(days, dcls, nSum, grp) {
  const m = eventMap();
  return `<tr class="ev-row"><td class="sticky ev-head" colspan="${SH.gcol || 1}">行事</td>${days.map(day => `<td class="ev-cell ${dcls(day)} ${SH.evDay === day.ds ? 'ev-sel' : ''}" onclick="openEventCell('${day.ds}')" title="押して行事を入力">${m[day.ds] ? `<div class="ev-txt">${esc(m[day.ds])}</div>` : ''}</td>`).join('')}${grp ? [["sg-off sum-first", "休み・出勤"], ["sg-pat sg-start", "番の回数"], ["sg-tot sg-start", "時間・換算"]].map(([c, l], i) => grp[i] ? `<td colspan="${grp[i]}" class="sg-lbl ${c}">${l}</td>` : "").join("") : `<td colspan="${nSum}" class="sum-first"></td>`}</tr>`;
}
function openEventCell(ds) { SH.sel = null; SH.selEnd = null; SH.evDay = ds; render(); setTimeout(() => { const t = document.getElementById('evText'); if (t) t.focus(); }, 0); }
// 行事を入れる日：行事の行を選んでいればその日、マスを選んでいれば選んだ範囲の日
function eventDays() { return SH.evDay ? [SH.evDay] : [...new Set(selRange().map(x => x.ds))]; }
function eventQuickBtns() {
  const days = eventDays(), m = eventMap();
  return eventButtons().map((n, i) => { const on = days.length && days.every(ds => eventLines(m[ds]).includes(n));
    return `<button class="pal-btn pal-ev ${on ? 'on' : ''}" onclick="toggleEvent(${i})" title="${esc(n)}を行事に入れる／外す">${esc(n)}</button>`; }).join('');
}
async function toggleEvent(i) {
  const name = eventButtons()[i], days = eventDays(); if (!name || !days.length) return;
  const map = Object.assign({}, eventMap());
  const all = days.every(ds => eventLines(map[ds]).includes(name));
  days.forEach(ds => {
    let l = eventLines(map[ds]);
    l = all ? l.filter(x => x !== name) : (l.includes(name) ? l : l.concat(name));
    if (l.length) map[ds] = l.join('\n'); else delete map[ds];
  });
  await saveRulesPatch({ 行事: map }, all ? `「${name}」を外しました` : `「${name}」を入れました`);
}
async function addEventButton() {
  const v = (prompt('ボタンにする行事名を入力してください（例：誕生日会）') || '').trim(); if (!v) return;
  const l = eventButtons().slice(); if (l.includes(v)) { toast('もうあります'); return; }
  l.push(v); await saveRulesPatch({ 行事ボタン: l }, `「${v}」のボタンを追加しました`);
}
async function removeEventButton(i) {
  const l = eventButtons().slice(); if (!confirm(`「${l[i]}」のボタンを消しますか？（入れた行事は消えません）`)) return;
  l.splice(i, 1); await saveRulesPatch({ 行事ボタン: l }, 'ボタンを消しました');
}
async function saveEventText(clear) {
  const ds = SH.evDay; if (!ds) return;
  const t = document.getElementById('evText');
  const v = clear ? '' : eventLines(t ? t.value.replace(/\r/g, '') : '').join('\n');
  const map = Object.assign({}, eventMap());
  if (v) map[ds] = v; else delete map[ds];
  await saveRulesPatch({ 行事: map }, clear ? '行事を消しました' : '行事を保存しました');
}
function eventPaletteHTML() {
  const ds = SH.evDay, wd = WD_S[new Date(ds).getDay()], v = eventMap()[ds] || '';
  return `<div class="palette">
    <div class="pal-head"><b>行事</b> ${Number(ds.slice(8))}日（${wd}）<span class="sh-spacer"></span>
      <button class="sheet-x" onclick="moveEventDay(-1)" title="前の日"><i class="ti ti-chevron-left"></i></button>
      <button class="sheet-x" onclick="moveEventDay(1)" title="次の日"><i class="ti ti-chevron-right"></i></button>
      <button class="sheet-x" onclick="SH.evDay=null;render()"><i class="ti ti-x"></i></button></div>
    <div class="pal-row"><span class="pal-lbl">ボタン</span><div class="pal-btns">${eventButtons().map((n, i) => `<span class="ev-btn-wrap">${eventQuickBtns().split('</button>')[i]}</button><button class="ev-btn-x" onclick="removeEventButton(${i})" title="このボタンを消す"><i class="ti ti-x"></i></button></span>`).join('')}
      <button class="pal-btn pal-ev" onclick="addEventButton()" title="行事のボタンを追加"><i class="ti ti-plus"></i>ボタンを追加</button></div></div>
    <div class="pal-row"><span class="pal-lbl">手入力</span><div class="pal-btns">
      <textarea class="input ev-text" id="evText" rows="3" placeholder="行事名（改行すると、ちがう行事として分けて書けます）" onkeydown="if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();saveEventText()}">${esc(v)}</textarea>
      <button class="btn btn-primary btn-sm" onclick="saveEventText()"><i class="ti ti-check"></i>保存</button>
      <button class="btn btn-ghost btn-sm" onclick="saveEventText(true)" ${v ? '' : 'disabled'}><i class="ti ti-eraser"></i>消す</button></div></div>
    <div class="note" style="margin:2px 0 0 52px">Enterで改行、Ctrl＋Enterか「保存」で保存。ボタンは押すと入れる／もう一度押すと外す（すぐ保存）。勤務のマスを選んでいるときも、「10」の右のボタンでその日の行事を入れられます。</div>
  </div>`;
}
function moveEventDay(d) {
  const days = SH.ev.days, i = days.findIndex(x => x.ds === SH.evDay), j = i + d;
  if (j >= 0 && j < days.length) openEventCell(days[j].ds);
}
