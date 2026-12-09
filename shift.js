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
};
const WD_S = ['日', '月', '火', '水', '木', '金', '土'];

// ---------- 読み込み ----------
async function loadShift() {
  const months = S.boot.months;
  if (!months.some(m => m.年月 === SH.month)) {
    const mk = months.filter(m => m.状態 === '作成中').sort((a, b) => a.年月 < b.年月 ? -1 : 1)[0]
      || months.slice().sort((a, b) => a.年月 < b.年月 ? 1 : -1)[0];
    SH.month = mk ? mk.年月 : '';
  }
  SH.data = null; SH.sel = null; render();
  if (!SH.month) { render(); return; }
  try {
    const d = await ShiftAPI.get(S.garden, SH.month);
    SH.data = d;
    SH.cells = {};
    d.staff.forEach(s => SH.cells[s.id] = {});
    d.shifts.forEach(x => { if (SH.cells[x.職員id]) SH.cells[x.職員id][x.日付] = { 記号: x.記号, 調整: x.調整 }; });
    SH.req = {};
    d.requests.forEach(r => { (SH.req[r.職員id] = SH.req[r.職員id] || {})[r.日付] = r; });
    SH.dirty = false;
    reEval();
  } catch (e) { handleError(e); }
  render();
}

function shiftCtx() {
  const d = SH.data;
  const hol = {}; (d.holidays || []).forEach(h => hol[h.日付] = h.名称);
  return {
    ym: SH.month, staff: d.staff, patterns: d.patterns, shifts: SH.cells, requests: SH.req,
    conds: d.conds || {}, rules: d.rules, holidays: hol, month: d.month,
  };
}
function reEval() { SH.ev = ShiftRules.evaluate(shiftCtx()); }

function shiftPickMonth(ym) {
  if (SH.dirty && !confirm('保存していない変更があります。月を切り替えますか？')) return;
  SH.month = ym; SH.dirty = false; loadShift();
}

// ---------- 表示用 ----------
function cellText(c) {
  if (!c || !c.記号) return '';
  const a = Number(c.調整) || 0;
  return c.記号 + (a ? (a > 0 ? '+' : '') + a : '');
}
function cellKindClass(info) {
  return { work: 'k-work', off: 'k-off', offreq: 'k-req', paid: 'k-paid', half: 'k-half', special: 'k-sp', unknown: 'k-unk' }[info.kind] || '';
}

function shiftHTML() {
  const months = S.boot.months.slice().sort((a, b) => a.年月 < b.年月 ? -1 : 1);
  if (!months.length) return `<div class="empty">月がまだ登録されていません。設定タブの「月の設定」で追加してください。</div>`;
  const chips = months.map(m => `<button class="chip ${m.年月 === SH.month ? 'on' : ''}" onclick="shiftPickMonth('${m.年月}')">${ymLabel(m.年月)} <span class="badge ${STATE_BADGE[m.状態] || 'b-prep'}">${esc(m.状態)}</span></button>`).join('');
  const d = SH.data;
  if (!d) return `<div class="section"><div class="chips">${chips}</div></div><div class="loading"><i class="ti ti-loader-2"></i>読み込み中…</div>`;

  const ev = SH.ev;
  const nErr = ev.issues.filter(i => i.level === 'error').length;
  const nWarn = ev.issues.length - nErr;
  const m = d.month || {};

  const toolbar = `<div class="sh-toolbar">
    <button class="btn btn-green btn-sm" onclick="openGenSheet()"><i class="ti ti-wand"></i>自動作成</button>
    <button class="btn ${SH.dirty ? 'btn-primary' : 'btn-ghost'} btn-sm" id="shSave" onclick="saveShift()" ${SH.busy ? 'disabled' : ''}><i class="ti ti-device-floppy"></i>${SH.busy ? '保存中…' : SH.dirty ? '保存する' : '保存済み'}</button>
    <button class="btn btn-ghost btn-sm issue-btn" onclick="SH.showIssues=!SH.showIssues;render()">
      <span class="dot-e">●</span>${nErr} <span class="dot-w">●</span>${nWarn} <i class="ti ti-chevron-${SH.showIssues ? 'up' : 'down'}"></i></button>
    <select class="input sh-state" onchange="changeMonthState(this.value)">${S.boot.constants.MONTH_STATES.map(s => `<option ${s === m.状態 ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <span class="sh-spacer"></span>
    <button class="btn btn-ghost btn-sm" onclick="openRulesSheet()"><i class="ti ti-adjustments"></i>ルール</button>
    <button class="btn btn-ghost btn-sm" onclick="copyShiftForExcel()"><i class="ti ti-clipboard-copy"></i>Excel用コピー</button>
    <button class="btn btn-ghost btn-sm" onclick="downloadShiftCSV()"><i class="ti ti-download"></i>CSV</button>
  </div>`;

  const issues = SH.showIssues ? `<div class="card issue-list">${ev.issues.length ? ev.issues.map((it, i) =>
    `<div class="issue ${it.level}" onclick="jumpIssue(${i})"><i class="ti ${it.level === 'error' ? 'ti-alert-circle' : 'ti-alert-triangle'}"></i>${esc(it.msg)}</div>`).join('')
    : '<div class="empty">問題はありません</div>'}</div>` : '';

  return `<div class="section"><div class="chips">${chips}</div></div>
    ${toolbar}${issues}
    <div class="muted" style="padding:0 12px 6px">セルをクリックして番を選びます（キーボード：数字・k=休・x=×・y=有・h=半、矢印で移動、Deleteで消去）。<span class="req-dot"></span>は希望のある日、日付の下の記号をクリックすると30分ごとの配置を確認できます。</div>
    ${shiftTableHTML()}
    ${commentsHTML()}
    <div style="height:${SH.sel ? 150 : 20}px"></div>
    ${SH.sel ? paletteHTML() : ''}`;
}

function shiftTableHTML() {
  const d = SH.data, ev = SH.ev;
  const days = ev.days;
  const pm = {}; d.patterns.forEach(p => pm[p.記号] = p);
  const workPats = d.patterns.filter(p => p.種別 === '勤務');
  const hasSalary = d.staff.some(s => ((d.conds || {})[s.id] || {}).時給);
  const dcls = day => !day.open ? 'closed' : day.sat ? 'sat' : '';

  // ---- 見出し ----
  let head = `<tr><th class="sticky">職員</th>`;
  days.forEach(day => {
    const ds = ev.daySum[day.ds];
    const st = ds.status === 'error' ? '<span class="st-e">✕</span>' : ds.status === 'warn' ? '<span class="st-w">!</span>' : ds.status === 'ok' ? '<span class="st-o">○</span>' : '';
    head += `<th class="${dcls(day)} ${day.wd === 0 ? 'sun' : ''}" onclick="openDayDetail('${day.ds}')" style="cursor:pointer">${day.d}<br><small>${WD_S[day.wd]}</small><br>${st}</th>`;
  });
  const sumHeads = ['休日', '出勤', '土休', '有給'].concat(workPats.map(p => p.記号), ['遅番', '時間', '常勤換算'], hasSalary ? ['給与目安'] : []);
  head += sumHeads.map((h, i) => `<th class="sum-h ${i === 0 ? 'sum-first' : ''}">${esc(h)}</th>`).join('') + '</tr>';

  // ---- 職員の行 ----
  const rows = d.staff.map(st => {
    const sum = ev.staffSum[st.id];
    const cm = (d.comments || []).find(c => c.職員id === st.id);
    let tds = '';
    days.forEach(day => {
      const c = (SH.cells[st.id] || {})[day.ds];
      const info = ShiftRules.cellInfo(c, pm);
      const r = (SH.req[st.id] || {})[day.ds];
      const flags = ((ev.cellFlags[st.id] || {})[day.ds]) || [];
      const fl = flags.some(f => f.level === 'error') ? 'f-err' : flags.length ? 'f-warn' : '';
      const sel = SH.sel && SH.sel.sid === st.id && SH.sel.ds === day.ds ? 'sel' : '';
      const reqTitle = r ? (r.種別 === '番希望' ? r.値 + '番希望' : r.種別 === '時間希望' ? '時間希望：' + r.値 : r.種別) : '';
      const title = [reqTitle, ...flags.map(f => f.msg)].filter(Boolean).join('\n');
      const ghost = !c && r ? `<span class="ghost">${esc(r.種別 === '休み希望' ? '×' : r.種別 === '有給希望' ? '有' : r.種別 === '番希望' ? r.値 : '時')}</span>` : '';
      tds += `<td class="cell ${dcls(day)} ${cellKindClass(info)} ${fl} ${sel}" title="${esc(title)}" onclick="selCell('${st.id}','${day.ds}')">${esc(cellText(c))}${ghost}${r ? '<span class="req-dot"></span>' : ''}</td>`;
    });
    const offCls = sum.assigned && sum.off !== sum.offTarget ? 'bad' : '';
    const vals = [
      `<span class="${offCls}">${sum.off}/${sum.offTarget}</span>`, sum.work, sum.sat, sum.paid,
      ...workPats.map(p => sum.perPat[p.記号] || ''),
      sum.late, round1(sum.hours), sum.fte != null ? sum.fte.toFixed(2) : '',
      ...(hasSalary ? [sum.salary != null ? sum.salary.toLocaleString() : ''] : []),
    ];
    return `<tr><td class="sticky name-cell" title="${esc(cm && cm.コメント ? '希望・連絡：' + cm.コメント : '')}">
      <div class="nm">${esc(st.職員名)}${cm && cm.コメント ? ' <i class="ti ti-message" style="color:var(--gd)"></i>' : ''}</div>
      <div class="cls">${esc([st.担当クラス, st.配置区分 !== '保育士' ? st.配置区分 : ''].filter(Boolean).join('・'))}</div></td>
      ${tds}${vals.map((v, i) => `<td class="sum ${i === 0 ? 'sum-first' : ''}">${v}</td>`).join('')}</tr>`;
  }).join('');

  // ---- 下の集計 ----
  const foot = [];
  const frow = (label, fn, cls = '') => foot.push(`<tr class="foot ${cls}"><td class="sticky">${label}</td>${days.map(day => `<td class="${dcls(day)}">${fn(day, ev.daySum[day.ds])}</td>`).join('')}<td colspan="${sumHeads.length}" class="sum-first"></td></tr>`);
  frow('出勤人数', (day, x) => x.workers || '', 'foot-top');
  const classes = [];
  d.staff.forEach(s => { if (s.担当クラス && ShiftRules.category(s) && !classes.includes(s.担当クラス)) classes.push(s.担当クラス); });
  classes.forEach(c => frow(`<span class="muted">${esc(c)}</span> 出勤`, (day, x) => x.open ? (x.classWork[c] || 0) : ''));
  workPats.forEach(p => frow(`<span class="muted">${esc(p.記号)}番</span>`, (day, x) => x.perPat[p.記号] || ''));
  frow('休み（休・×・有など）', (day, x) => x.offCount || '');
  frow('必要数（最大）', (day, x) => x.open && x.peakNeed ? x.peakNeed : '');
  frow('最小の余裕', (day, x) => x.open && x.minSlack != null ? `<span class="${x.minSlack < 0 ? 'bad' : x.minSlack === 0 ? 'tight' : ''}">${x.minSlack}</span>` : '');
  frow('判定', (day, x) => {
    if (!x.open) return '';
    if (x.status === 'none') return '';
    const e = x.problems.filter(p => p.level === 'error');
    if (!e.length) return '<span class="st-o">○</span>';
    const short = e.some(p => p.msg.includes('保育士不在') || p.msg.includes('保不在')) ? '保不在' : e.some(p => p.msg.includes('〜')) ? '基準未満' : e.some(p => p.msg.includes('休憩')) ? '休憩' : '要確認';
    return `<span class="bad" style="cursor:pointer" onclick="openDayDetail('${day.ds}')">${short}</span>`;
  }, 'foot-judge');

  return `<div class="tbl-wrap sh-wrap"><table class="tbl sh-tbl"><thead>${head}</thead><tbody>${rows}${foot.join('')}</tbody></table></div>`;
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
function selCell(sid, ds) { SH.sel = { sid, ds }; render(); }

function paletteHTML() {
  const d = SH.data, sel = SH.sel;
  const st = d.staff.find(s => s.id === sel.sid);
  const c = (SH.cells[sel.sid] || {})[sel.ds];
  const r = (SH.req[sel.sid] || {})[sel.ds];
  const flags = ((SH.ev.cellFlags[sel.sid] || {})[sel.ds]) || [];
  const wd = WD_S[new Date(sel.ds).getDay()];
  const reqTxt = r ? `<span class="badge b-open">${esc(r.種別 === '番希望' ? r.値 + '番希望' : r.種別 === '時間希望' ? r.値 : r.種別)}</span>` : '';
  const btns = d.patterns.map((p, i) => `<button class="pal-btn ${c && c.記号 === p.記号 ? 'on' : ''} ${p.種別 !== '勤務' ? 'pal-off' : ''}" onclick="setCellPat(${i})" title="${esc(p.開始 ? p.開始 + '〜' + p.終了 : p.種別)}">${esc(p.記号)}</button>`).join('');
  return `<div class="palette">
    <div class="pal-head"><b>${esc(st ? st.職員名 : '')}</b> ${Number(sel.ds.slice(8))}日（${wd}） ${reqTxt}
      ${flags.map(f => `<span class="pal-flag ${f.level}">${esc(f.msg)}</span>`).join('')}
      <span class="sh-spacer"></span>
      <button class="sheet-x" onclick="moveSel(0,-1)" title="前の日"><i class="ti ti-chevron-left"></i></button>
      <button class="sheet-x" onclick="moveSel(0,1)" title="次の日"><i class="ti ti-chevron-right"></i></button>
      <button class="sheet-x" onclick="SH.sel=null;render()"><i class="ti ti-x"></i></button></div>
    <div class="pal-btns">${btns}
      <button class="pal-btn pal-adj" onclick="adjCell(0.5)">+0.5</button>
      <button class="pal-btn pal-adj" onclick="adjCell(-0.5)">−0.5</button>
      <button class="pal-btn pal-adj" onclick="customCell()">時刻</button>
      <button class="pal-btn pal-clear" onclick="clearCell()"><i class="ti ti-eraser"></i></button></div>
  </div>`;
}

function putCell(sid, ds, val) {
  if (!SH.cells[sid]) SH.cells[sid] = {};
  if (val) SH.cells[sid][ds] = val; else delete SH.cells[sid][ds];
  SH.dirty = true;
  reEval();
}
function setCellPat(i, advance = true) {
  const p = SH.data.patterns[i]; if (!p || !SH.sel) return;
  putCell(SH.sel.sid, SH.sel.ds, { 記号: p.記号, 調整: '' });
  if (advance) moveSel(0, 1, true); else render();
}
function adjCell(delta) {
  const { sid, ds } = SH.sel;
  const c = (SH.cells[sid] || {})[ds];
  if (!c) { toast('先に番を選んでください'); return; }
  const a = Math.round(((Number(c.調整) || 0) + delta) * 10) / 10;
  putCell(sid, ds, { 記号: c.記号, 調整: a ? String(a) : '' });
  render();
}
function customCell() {
  const v = prompt('時刻を入力してください（例：8:00-16:00）');
  if (v == null) return;
  if (!/^\d{1,2}:\d{2}\s*[-~〜～]\s*\d{1,2}:\d{2}$/.test(v.trim())) { toast('「8:00-16:00」の形で入力してください'); return; }
  putCell(SH.sel.sid, SH.sel.ds, { 記号: v.trim().replace(/\s/g, '').replace(/[~〜～]/, '-'), 調整: '' });
  render();
}
function clearCell() { putCell(SH.sel.sid, SH.sel.ds, null); render(); }

function moveSel(dr, dc, quiet) {
  if (!SH.sel) return;
  const staff = SH.data.staff, days = SH.ev.days;
  let r = staff.findIndex(s => s.id === SH.sel.sid), c = days.findIndex(d => d.ds === SH.sel.ds);
  r = Math.max(0, Math.min(staff.length - 1, r + dr));
  c = c + dc;
  if (c >= days.length) { c = 0; r = Math.min(staff.length - 1, r + 1); }
  if (c < 0) { c = days.length - 1; r = Math.max(0, r - 1); }
  SH.sel = { sid: staff[r].id, ds: days[c].ds };
  render();
  // 選択したセルが見えるようにスクロール
  const el = document.querySelector('.sh-tbl td.sel');
  if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

document.addEventListener('keydown', e => {
  if (S.nav !== 'shift' || !SH.sel || S.sheet) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  const k = e.key;
  if (k === 'ArrowRight') { moveSel(0, 1); e.preventDefault(); return; }
  if (k === 'ArrowLeft') { moveSel(0, -1); e.preventDefault(); return; }
  if (k === 'ArrowDown') { moveSel(1, 0); e.preventDefault(); return; }
  if (k === 'ArrowUp') { moveSel(-1, 0); e.preventDefault(); return; }
  if (k === 'Delete' || k === 'Backspace') { clearCell(); e.preventDefault(); return; }
  if (k === 'Escape') { SH.sel = null; render(); return; }
  const pats = SH.data.patterns;
  const byType = t => pats.findIndex(p => p.種別 === t);
  const map = { k: byType('公休'), x: byType('希望休'), y: byType('有給'), h: byType('半休') };
  let i = pats.findIndex(p => p.記号 === k);
  if (i < 0 && map[k.toLowerCase()] !== undefined) i = map[k.toLowerCase()];
  if (i >= 0) { setCellPat(i); e.preventDefault(); }
});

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
    await ShiftAPI.save(S.garden, SH.month, cells);
    SH.dirty = false;
    toast('保存しました');
  } catch (e) { handleError(e); }
  SH.busy = false;
  render();
}

async function changeMonthState(state) {
  const m = SH.data.month;
  if (state === '確定' && SH.dirty) { toast('先にシフトを保存してください'); render(); return; }
  if (state === '確定' && !confirm('確定すると、職員が自分のシフトを見られるようになります。確定しますか？')) { render(); return; }
  try {
    await MonthAPI.save({ 園: S.garden, 年月: m.年月, 公休数: m.公休数, 状態: state, 希望締切: m.希望締切 });
    m.状態 = state;
    const bm = S.boot.months.find(x => x.年月 === m.年月); if (bm) bm.状態 = state;
    toast(`「${state}」にしました`);
  } catch (e) { handleError(e); }
  render();
}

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
function openGenSheet() { S.sheet = { type: 'gen' }; render(); }
function genSheetHTML() {
  const filled = Object.values(SH.cells).some(r => Object.keys(r).length);
  return `<div class="sheet-h"><h3>シフトの自動作成</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="note" style="margin-bottom:12px">次の順番で作ります。
      <ol style="margin:6px 0 0 18px">
        <li>休み希望（×）・有給希望（有）・休園日・固定休を入れる</li>
        <li>公休数に合わせて休みを割り振る（連勤上限を超えないように、余裕のある日・土曜を優先）</li>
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
  SH.cells = ShiftRules.generate(shiftCtx(), mode);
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
    <div class="section-title" style="margin-top:12px"><i class="ti ti-coffee"></i>休憩の割り当て（参考）</div>
    <div class="chips" style="margin-bottom:12px">${br}</div>
    <div class="tbl-wrap" style="margin:0;max-height:none"><table class="tbl dd-tbl"><thead><tr><th>時刻</th><th>児童(推定)</th><th>必要</th><th>保育士</th><th>みなし</th><th>支援員</th><th>全職員</th><th>余裕</th><th>問題</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="note" style="margin-top:8px">必要数＝年齢別の児童数（ルールの人数×登園率）から計算＋1（最低${ShiftRules.mergeRules(SH.data.rules).最低人数}名）。保育従事者＝保育士＋子育て支援員＋みなし保育士（1名まで）。余裕＝休憩などで抜けられる人数の目安。</div>`;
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
  const foot = [['出勤人数'].concat(['', ''], ev.days.map(day => ev.daySum[day.ds].workers || ''))]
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
//  シフト作成ルール（園ごと）
// ============================================================
function openRulesSheet() {
  const base = (S.nav === 'shift' && SH.data) ? SH.data.rules : S.boot.rules;
  S.sheet = { type: 'rules', r: ShiftRules.mergeRules(base) };
  render();
}
function rulesSheetHTML() {
  const r = S.sheet.r;
  const pats = (S.boot.patterns || []).filter(p => p.種別 === '勤務');
  const psel = (id, val) => `<select class="input" id="${id}">${pats.map(p => `<option ${p.記号 === String(val) ? 'selected' : ''}>${esc(p.記号)}</option>`).join('')}</select>`;
  const num = (id, val, step = 1) => `<input class="input" id="${id}" type="number" step="${step}" inputmode="decimal" value="${esc(val)}">`;
  const kids = r.児童.map((c, i) => `<div class="kid-row">
      <input class="input" id="k_cls_${i}" value="${esc(c.クラス)}" placeholder="クラス名">
      <select class="input" id="k_grp_${i}">${ShiftRules.AGE_GROUPS.map(g => `<option ${g === c.区分 ? 'selected' : ''}>${g}</option>`).join('')}</select>
      <input class="input" id="k_n_${i}" type="number" inputmode="numeric" value="${esc(c.人数)}" placeholder="人数">
      <button class="sheet-x" onclick="rulesEdit(()=>S.sheet.r.児童.splice(${i},1))"><i class="ti ti-trash"></i></button></div>`).join('');
  const rates = r.登園率.map(([t, v], i) => `<div class="rate-row">
      <input class="input" id="rt_t_${i}" type="time" value="${esc(t)}">
      <input class="input" id="rt_v_${i}" type="number" inputmode="numeric" value="${esc(v)}"><span class="muted">%</span>
      <button class="sheet-x" onclick="rulesEdit(()=>S.sheet.r.登園率.splice(${i},1))"><i class="ti ti-trash"></i></button></div>`).join('');
  return `<div class="sheet-h"><h3>シフト作成ルール（${esc(S.garden)}）</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="rule-sec">開所時間・休園日</div>
    <div class="grid2">
      <div class="field"><label>開所</label><input class="input" id="r_open" type="time" value="${esc(r.開所)}"></div>
      <div class="field"><label>閉所</label><input class="input" id="r_close" type="time" value="${esc(r.閉所)}"></div>
      <div class="field"><label>土曜の閉所</label><input class="input" id="r_close_sat" type="time" value="${esc(r.土曜閉所 || r.閉所)}"></div>
    </div>
    <div class="field"><label>休園曜日（祝日は自動で休園）</label><div class="chips">${WD_S.map((w, i) => `<button class="chip ${r.休園曜日.includes(i) ? 'on' : ''}" onclick="rulesEdit(()=>{const a=S.sheet.r.休園曜日;const k=a.indexOf(${i});k<0?a.push(${i}):a.splice(k,1)})">${w}</button>`).join('')}</div></div>

    <div class="rule-sec">配置基準（企業主導型保育事業）</div>
    <div class="grid2">
      ${ShiftRules.AGE_GROUPS.map((g, i) => `<div class="field"><label>${g}：児童何人に1人</label>${num('r_div_' + i, r.割る数[g])}</div>`).join('')}
      <div class="field"><label>最低人数</label>${num('r_min', r.最低人数)}</div>
    </div>
    <div class="note">3歳15・4歳以上25は配置改善加算の基準です。加算を受けていない場合は20・30にしてください。必要数＝各年齢の（児童数÷人数を小数第1位で切り捨て）の合計＋1を四捨五入。</div>

    <div class="rule-sec">早番・遅番</div>
    <div class="grid2">
      <div class="field"><label>早番の番</label>${psel('r_e_sym', r.早番.番)}</div>
      <div class="field"><label>早番の人数</label>${num('r_e_n', r.早番.人数)}</div>
      <div class="field"><label>遅番の番（平日）</label>${psel('r_l_wd', r.遅番.平日)}</div>
      <div class="field"><label>遅番の番（土曜）</label>${psel('r_l_sat', r.遅番.土曜)}</div>
      <div class="field"><label>最終の番の人数</label>${num('r_l_n', r.遅番.人数)}</div>
      <div class="field"><label>連勤の上限（日）</label>${num('r_run', r.連勤上限)}</div>
    </div>
    <div class="note">判定：早番・その日の最終の番に、それぞれ人数分と保育士1名以上。自動作成では上の番を使います。</div>

    <div class="rule-sec">休憩</div>
    <div class="grid2">
      <div class="field"><label>休憩が必要な勤務（時間を超える）</label>${num('r_b_thr', r.休憩.対象時間, 0.5)}</div>
      <div class="field"><label>休憩の長さ（分）</label>${num('r_b_len', r.休憩.長さ, 15)}</div>
      <div class="field"><label>勤務の最初と最後の除外（分）</label>${num('r_b_ex', r.休憩.除外, 15)}</div>
    </div>

    <div class="rule-sec">園児数（時間帯ごとの必要数の計算に使います）</div>
    ${kids}
    <button class="btn btn-ghost btn-sm" onclick="rulesEdit(()=>S.sheet.r.児童.push({クラス:'',区分:'4歳以上',人数:0}))"><i class="ti ti-plus"></i>クラスを追加</button>
    <div class="rule-sec">登園率（その時刻にいる園児の割合）</div>
    <div class="note" style="margin-bottom:6px">時刻からつぎの時刻まで、この割合の園児がいるとして計算します。実際の登降園に合わせて調整してください。</div>
    ${rates}
    <button class="btn btn-ghost btn-sm" onclick="rulesEdit(()=>S.sheet.r.登園率.push(['',0]))"><i class="ti ti-plus"></i>時刻を追加</button>
    <div class="field" style="margin-top:10px"><label>土曜の登園率（平日に対する割合 %）</label>${num('r_sat', r.土曜登園率)}</div>

    <button class="btn btn-green btn-block" id="rulesSave" onclick="saveRulesForm()" style="margin-top:10px"><i class="ti ti-check"></i>保存</button>`;
}
function readRulesForm() {
  const r = S.sheet.r;
  const v = id => { const el = document.getElementById(id); return el ? el.value : undefined; };
  const n = id => Number(v(id));
  r.開所 = v('r_open') || r.開所; r.閉所 = v('r_close') || r.閉所; r.土曜閉所 = v('r_close_sat') || r.閉所;
  ShiftRules.AGE_GROUPS.forEach((g, i) => { if (v('r_div_' + i) !== undefined) r.割る数[g] = n('r_div_' + i) || 1; });
  r.最低人数 = n('r_min') || 2;
  r.早番 = { 番: v('r_e_sym'), 人数: n('r_e_n') || 0 };
  r.遅番 = { 平日: v('r_l_wd'), 土曜: v('r_l_sat'), 人数: n('r_l_n') || 0 };
  r.連勤上限 = n('r_run') || 0;
  r.休憩 = { 対象時間: n('r_b_thr'), 長さ: n('r_b_len'), 除外: n('r_b_ex') };
  r.児童 = r.児童.map((c, i) => ({ クラス: v('k_cls_' + i) || '', 区分: v('k_grp_' + i) || c.区分, 人数: n('k_n_' + i) || 0 }));
  r.登園率 = r.登園率.map((x, i) => [v('rt_t_' + i) || '', n('rt_v_' + i) || 0]).filter(x => x[0] || x[1]);
  r.登園率.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  r.土曜登園率 = n('r_sat');
  return r;
}
function rulesEdit(fn) { readRulesForm(); fn(); render(); }
async function saveRulesForm() {
  const r = readRulesForm();
  document.getElementById('rulesSave').disabled = true;
  try {
    await ShiftAPI.saveRules(S.garden, r);
    S.boot.rules = r;
    if (SH.data) { SH.data.rules = r; reEval(); }
    S.sheet = null; toast('ルールを保存しました');
  } catch (e) { handleError(e); }
  render();
}

// ============================================================
//  個人条件（職員ごと）
// ============================================================
function openCondSheet(sid) {
  const st = (S.boot.staff || []).find(s => s.id === sid);
  const c = Object.assign({ 入れる番: [], 固定休: [] }, (S.boot.conds || {})[sid] || {});
  S.sheet = { type: 'cond', sid, name: st ? st.職員名 : '', c: JSON.parse(JSON.stringify(c)) };
  render();
}
function condSheetHTML() {
  const c = S.sheet.c;
  const pats = (S.boot.patterns || []).filter(p => p.種別 === '勤務');
  const num = (id, val, ph) => `<input class="input" id="${id}" type="number" inputmode="numeric" value="${esc(val == null ? '' : val)}" placeholder="${ph || '指定なし'}">`;
  return `<div class="sheet-h"><h3>${esc(S.sheet.name)} さんの条件</h3><button class="sheet-x" onclick="closeSheet()"><i class="ti ti-x"></i></button></div>
    <div class="field"><label>入れる番（えらばなければ8時間の番すべて）</label>
      <div class="chips">${pats.map((p, i) => `<button class="chip ${c.入れる番.includes(p.記号) ? 'on' : ''}" onclick="condTogglePat(${i})">${esc(p.記号)}</button>`).join('')}</div>
      <div class="note" style="margin-top:4px">例：調理は「3」だけ、短時間パートは「6(6h)」だけ、遅番ができない人は7・8・9をはずす。</div></div>
    <div class="field"><label>固定休の曜日</label>
      <div class="chips">${WD_S.map((w, i) => `<button class="chip ${c.固定休.includes(i) ? 'on' : ''}" onclick="condEdit(()=>{const a=S.sheet.c.固定休;const k=a.indexOf(${i});k<0?a.push(${i}):a.splice(k,1)})">${w}</button>`).join('')}</div></div>
    <div class="grid2">
      <div class="field"><label>公休数（この人だけ違う場合）</label>${num('c_off', c.公休数, '月の設定どおり')}</div>
      <div class="field"><label>連勤の上限（日）</label>${num('c_run', c.連勤上限, 'ルールどおり')}</div>
      <div class="field"><label>月の労働時間の下限</label>${num('c_hmin', c.月時間下限, '例：126（社保）')}</div>
      <div class="field"><label>月の労働時間の上限</label>${num('c_hmax', c.月時間上限)}</div>
      <div class="field"><label>時給（円）</label>${num('c_wage', c.時給)}</div>
      <div class="field"><label>月の給与の上限（円）</label>${num('c_smax', c.月給与上限, '例：108333（扶養）')}</div>
    </div>
    <div class="note" style="margin-bottom:12px">月の給与の上限は「時給×労働時間」で判定します（扶養内：年130万円÷12＝108,333円）。</div>
    <button class="btn btn-green btn-block" id="condSave" onclick="saveCondForm()"><i class="ti ti-check"></i>保存</button>`;
}
function readCondForm() {
  const c = S.sheet.c;
  const v = id => { const el = document.getElementById(id); return el && el.value !== '' ? Number(el.value) : ''; };
  c.公休数 = v('c_off'); c.連勤上限 = v('c_run'); c.月時間下限 = v('c_hmin'); c.月時間上限 = v('c_hmax'); c.時給 = v('c_wage'); c.月給与上限 = v('c_smax');
  Object.keys(c).forEach(k => { if (c[k] === '') delete c[k]; });
  return c;
}
function condEdit(fn) { readCondForm(); fn(); render(); }
function condTogglePat(i) {
  const sym = (S.boot.patterns || []).filter(p => p.種別 === '勤務')[i].記号;
  condEdit(() => { const a = S.sheet.c.入れる番; const k = a.indexOf(sym); k < 0 ? a.push(sym) : a.splice(k, 1); });
}
async function saveCondForm() {
  const c = readCondForm();
  document.getElementById('condSave').disabled = true;
  try {
    await ShiftAPI.saveCond(S.sheet.sid, c);
    (S.boot.conds = S.boot.conds || {})[S.sheet.sid] = c;
    if (SH.data) { (SH.data.conds = SH.data.conds || {})[S.sheet.sid] = c; reEval(); }
    S.sheet = null; toast('条件を保存しました');
  } catch (e) { handleError(e); }
  render();
}
