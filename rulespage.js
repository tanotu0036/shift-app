// ============================================================
//  シフト作成ルール（園ごと）— パソコン向けの1ページ
//  ・開所時間、配置基準、早番遅番、休憩
//  ・園児数（在籍）と、時間ごとの園児数（登降園の記録CSVから計算）
//  ・細かいルール（定型。自動でチェック・自動作成に反映）
//  ・ルールメモ（自由記述。シフト表の上に表示）
// ============================================================

const RP = { r: null, dirty: false, csv: null };
const RULE_TYPES = ['番の人数', '時間帯の人数', '同時に休まない', '番の回数', '同じ番の連続', '番の優先', '曜日の番', '休みにしない日'];

function openRulesSheet() { go('rules'); }
function loadRulesPage() {
  RP.r = ShiftRules.mergeRules(S.boot.rules);
  // 以前に読み込んだ登降園の記録（読み込んだときの在籍がない）：保存されている今の在籍を、読み込んだときの在籍として自動で覚える（次に保存したときに一緒に保存）
  const st = RP.r.滞在;
  if (st && st.平日 && !st.在籍) { st.在籍 = ShiftRules.enrollBy(RP.r); if (st.在籍調整 === undefined) st.在籍調整 = true; }
  RP.dirty = false; RP.csv = null;
  render();
}

// ---------- 値の変更 ----------
function rpPath(path) {
  const ks = String(path).split('.');
  let o = RP.r;
  ks.slice(0, -1).forEach(k => { o = o[k]; });
  return [o, ks[ks.length - 1]];
}
function rpSet(path, val, rerender) {
  const [o, k] = rpPath(path);
  o[k] = val;
  rpDirty();
  if (rerender) render();
}
function rpNum(path, val, rerender) { rpSet(path, val === '' ? '' : Number(val), rerender); }
function rpToggle(path, val) {
  const [o, k] = rpPath(path);
  const a = Array.isArray(o[k]) ? o[k] : (o[k] = []);
  const i = a.indexOf(val);
  if (i < 0) a.push(val); else a.splice(i, 1);
  rpDirty(); render();
}
function rpDirty() {
  RP.dirty = true;
  const b = document.getElementById('rpSave');
  if (b) { b.className = 'btn btn-primary'; b.innerHTML = '<i class="ti ti-device-floppy"></i>保存する'; }
  document.querySelectorAll('.cr-save .btn').forEach(x => { x.className = 'btn btn-primary btn-sm'; x.disabled = false; x.innerHTML = '<i class="ti ti-device-floppy"></i>保存する'; });
}
async function rpSave() {
  const b = document.getElementById('rpSave'); if (b) b.disabled = true;
  try {
    const r = JSON.parse(JSON.stringify(RP.r));
    r.登園率 = (r.登園率 || []).filter(x => x[0]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    await ShiftAPI.saveRules(S.garden, r);
    S.boot.rules = r;
    if (SH.data) { SH.data.rules = r; reEval(); }
    RP.dirty = false;
    toast('ルールを保存しました');
  } catch (e) { handleError(e); }
  render();
}

// ---------- 画面 ----------
function rulesPageHTML() {
  if (!isCreator()) return '<div class="empty">作成者だけが使えます</div>';
  const r = RP.r;
  const pats = (S.boot.patterns || []).filter(p => p.種別 === '勤務');
  const psel = (path, val, extra = []) => `<select class="input" onchange="rpSet('${path}', this.value)">${extra.concat(pats.map(p => p.記号)).map(s => `<option ${String(s) === String(val) ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>`;
  const num = (path, val, step = 1, w = '') => `<input class="input" type="number" step="${step}" value="${esc(val == null ? '' : val)}" onchange="rpNum('${path}', this.value)" ${w ? `style="width:${w}"` : ''}>`;
  const time = (path, val) => `<input class="input" type="time" value="${esc(val || '')}" onchange="rpSet('${path}', this.value)">`;
  const wdChips = (path, arr) => `<div class="chips">${WD_S.map((w, i) => `<button class="chip chip-sm ${(arr || []).includes(i) ? 'on' : ''}" onclick="rpToggle('${path}', ${i})">${w}</button>`).join('')}</div>`;

  const tab = RP.tab || '全体';
  const head = `<div class="rp-bar">
    <div class="rp-title"><i class="ti ti-adjustments"></i>シフト作成ルール（${esc(S.garden)}）</div>
    <div class="rp-tabs">${[['全体', 'ti-building'], ['個人', 'ti-user']].map(([t, ic]) => `<button class="rp-tab ${tab === t ? 'on' : ''}" onclick="RP.tab='${t}';render();scrollTo(0,0)"><i class="ti ${ic}"></i>${t}</button>`).join('')}</div>
    <span class="sh-spacer"></span>
    ${RP.dirty ? '<span class="muted">保存していない変更があります</span>' : ''}
    ${tab === '全体' || RP.dirty ? `<button class="btn ${RP.dirty ? 'btn-primary' : 'btn-ghost'}" id="rpSave" onclick="rpSave()"><i class="ti ti-device-floppy"></i>${RP.dirty ? '保存する' : '保存済み'}</button>` : '<span class="muted">個人の設定は、変えるとすぐ保存されます</span>'}
  </div>`;
  if (tab === '個人') return `<div class="rp">${head}${personalHTML(pats)}</div>`;

  const basic = `<div class="rp-card"><h4><i class="ti ti-clock"></i>開所時間・休園日</h4>
    <div class="rp-form">
      <label>開所</label>${time('開所', r.開所)}
      <label>閉所（平日）</label>${time('閉所', r.閉所)}
      <label>閉所（土曜）</label>${time('土曜閉所', r.土曜閉所 || r.閉所)}
      <label>休園曜日</label>${wdChips('休園曜日', r.休園曜日)}
    </div>
    <div class="note">祝日は自動で休園日になります。</div></div>`;

  const ratio = `<div class="rp-card"><h4><i class="ti ti-users-group"></i>配置基準（企業主導型保育事業）</h4>
    <div class="rp-form">
      ${ShiftRules.AGE_GROUPS.map(g => `<label>${g}</label><div class="rp-inline">児童 ${num('割る数.' + g, r.割る数[g], 1, '70px')} 人に保育従事者1人</div>`).join('')}
      <label>最低人数</label><div class="rp-inline">${num('最低人数', r.最低人数, 1, '70px')} 人（児童がいる時間はつねに）</div>
      <label>保育士比率（申請区分）</label><select class="input" onchange="rpNum('保育士割合', this.value)">${[50, 75, 100].map(x => `<option value="${x}" ${Number(r.保育士割合) === x ? 'selected' : ''}>${x}%（運営費の単価の区分）</option>`).join('')}</select>
      <label>30分ごとの保育士</label><select class="input" onchange="rpNum('時間帯の保育士割合', this.value)">${[[50, '半数以上（助成の最低条件）'], [75, '4分の3以上（定員20人以上の保育事業者型）'], [100, '全員（いつも保育士だけで配置）']].map(([x, t]) => `<option value="${x}" ${Number(r.時間帯の保育士割合 || 50) === x ? 'selected' : ''}>${t}</option>`).join('')}</select>
    </div>
    <div class="rp-sub">配置・番の人数に数えないクラス <span class="muted">（このクラスの職員は、保育士でも人数に数えません。「園長」は職種が園長の職員）</span></div>
    <div class="chips" style="margin-bottom:8px">${CLASSES.concat(['園長']).map(c => `<button class="chip chip-sm ${(r.数えないクラス || []).includes(c) ? 'on' : ''}" onclick="rpToggle('数えないクラス', '${esc(c)}')">${esc(c)}</button>`).join('')}</div>
    <div class="rp-sub">自動作成しないクラス <span class="muted">（このクラスの職員のシフトは、手で入れたままにします）</span></div>
    <div class="chips" style="margin-bottom:8px">${CLASSES.concat(['園長']).map(c => `<button class="chip chip-sm ${(r.自動作成しないクラス || []).includes(c) ? 'on' : ''}" onclick="rpToggle('自動作成しないクラス', '${esc(c)}')">${esc(c)}</button>`).join('')}</div>
    <div class="note" style="margin-bottom:6px"><b>保育士比率（申請区分）</b>は、月次報告と同じく<b>その月の常勤換算</b>で判定します（保育士の常勤換算の合計 ÷ 在籍人数から計算した必要な保育従事者数）。常勤換算では、有給・半休は出勤あつかいです（有給はその人の1日の勤務時間、半休は休んだ半分の時間を足します）。在籍人数は下の「クラスと在籍人数」を使います。<b>30分ごとの保育士</b>は、その時間にいる保育従事者のうち保育士が何割いるかの判定です。</div>
    <div class="note">必要数＝各年齢の（児童数÷人数を小数第1位で切り捨て）の合計＋1を四捨五入。3歳15・4歳以上25は配置改善加算の基準（加算なしなら20・30）。${r.休憩を判定する ? '休憩で抜ける時間帯も、この基準を満たすか判定します。' : '休憩は配置の計算に入れていません（出勤している人をそのまま数えます）。'}</div></div>`;

  const shifts = `<div class="rp-card"><h4><i class="ti ti-sunrise"></i>早番・遅番</h4>
    <div class="rp-shift">
      <label>早番</label><div class="rp-pat">${psel('早番.番', r.早番.番)}</div><div class="rp-inline">番を ${num('早番.人数', r.早番.人数, 1, '60px')} 人</div>
      <label>遅番（平日）</label><div class="rp-pat">${psel('遅番.平日', r.遅番.平日)}</div><div class="rp-inline rp-late">番を ${num('遅番.人数', r.遅番.人数, 1, '60px')} 人</div>
      <label>遅番（土曜）</label><div class="rp-pat">${psel('遅番.土曜', r.遅番.土曜)}</div>
    </div>
    <div class="note">早番・その日の最終の番には、人数分と保育士1名以上が必要として判定します。自動作成では、早番・遅番を決めた人数より多く入れません。</div>
    <label class="rp-check"><input type="checkbox" ${r.遅番の翌日早番NG !== false ? 'checked' : ''} onchange="rpSet('遅番の翌日早番NG', this.checked)"> 遅番の次の日に早番を入れない</label>
    <label class="rp-check"><input type="checkbox" ${r.ほかの遅番なし !== false ? 'checked' : ''} onchange="rpSet('ほかの遅番なし', this.checked)"> その日の遅番のほかに、遅い番（遅番の印がある番）を入れない <span class="muted">（例：平日は8番がいるので7番を入れない）</span></label>
    <label class="rp-check"><input type="checkbox" ${r.同じクラスで同じ番を避ける !== false ? 'checked' : ''} onchange="rpSet('同じクラスで同じ番を避ける', this.checked)"> 同じクラスの人どうしを、同じ日に同じ番にしない（できるだけ） <span class="muted">（職員の「担当クラス」が同じ人。休みもなるべく重ねない。配置基準が足りないときは、そちらを優先）</span></label>
    ${mergedClsHTML(r)}
    <div class="rp-sub">自動作成で使わない番 <span class="muted">（押して選ぶ。個人条件の「入れる番」で選んだ人には入れます）</span></div>
    <div class="chips">${pats.filter(p => p.種別 === '勤務').map(p => `<button class="chip chip-sm ${(r.使わない番 || []).map(String).includes(String(p.記号)) ? 'on' : ''}" onclick="rpToggle('使わない番', '${esc(p.記号)}')">${esc(p.記号)}番</button>`).join('')}</div>${builtinHTML('早番・遅番')}</div>`;

  const brk = `<div class="rp-card"><h4><i class="ti ti-coffee"></i>休憩</h4>
    <label class="rp-check" style="margin:0 0 10px"><input type="checkbox" ${r.休憩を判定する ? 'checked' : ''} onchange="rpSet('休憩を判定する', this.checked, true)"> 休憩で抜ける時間も、配置基準を満たすか判定する <span class="muted">（オフなら休憩は考えずに配置・判定します）</span></label>
    ${r.休憩を判定する ? `<div class="rp-form">
      <label>休憩が必要な勤務</label><div class="rp-inline">${num('休憩.対象時間', r.休憩.対象時間, 0.5, '70px')} 時間を超える勤務</div>
      <label>休憩の長さ</label><div class="rp-inline">${num('休憩.長さ', r.休憩.長さ, 15, '70px')} 分</div>
      <label>取れない時間</label><div class="rp-inline">勤務の最初と最後の ${num('休憩.除外', r.休憩.除外, 15, '70px')} 分</div>
    </div>
    <div class="note">休憩の時刻は入力しません。アプリが「回せる時間」に自動で割り当てて、回せるかを判定します。</div>` : ''}</div>`;

  return rpWithToc(`<div class="rp">${head}
    ${patternCardHTML()}
    <div class="rp-grid">${basic}${ratio}${shifts}${brk}</div>
    ${comboHTML(pats)}
    ${kasanCardHTML()}
    ${kidsHTML()}
    ${stayHTML()}
    ${wishTypesHTML()}
    ${customRulesHTML()}
    <div class="rp-card"><h4><i class="ti ti-notes"></i>その他のルール（自由に書けます）</h4>
      <textarea class="input rp-memo" placeholder="例：&#10;・4月は新入園児が慣れるまで0歳に保育士を1名多くつける&#10;・Aさんは第2・第4土曜は休み&#10;・行事の前日は全員出勤" oninput="rpSet('ルールメモ', this.value)">${esc(r.ルールメモ || '')}</textarea>
      <div class="note">ここに書いたルールは、シフト表の上に表示されます。自動作成はこの文を読めないので、守らせたいルールは上の「細かいルール」で選んで作り、「保存する」を押してください。選べる種類にないルールは Claude に伝えてください。Claude が自動作成に組み込んだルールは、それぞれの欄の「このほかに自動作成で守っていること」に書いてあります。</div>
      ${builtinHTML('希望・休み')}</div>
  </div>`);
}
// 目次：各欄の見出し（h4）を拾って、ページの上に「押すとその欄へ飛ぶ」ボタンを並べる
function rpWithToc(html) {
  const toc = [];
  html = html.replace(/<div class="rp-card"><h4><i class="ti ([^"]+)"><\/i>([^<（]+)/g, (all, ic, t) => {
    const id = 'rpc' + toc.length; toc.push(`<button class="rp-toc-b" onclick="document.getElementById('${id}').scrollIntoView({behavior:'smooth',block:'start'})"><i class="ti ${ic}"></i>${t.trim()}</button>`);
    return all.replace('<div class="rp-card">', `<div class="rp-card" id="${id}">`);
  });
  return html.replace('<div class="rp-card" id="rpc0">', `<div class="rp-toc"><span class="rp-toc-h"><i class="ti ti-list"></i>目次</span>${toc.join('')}</div><div class="rp-card" id="rpc0">`);
}

// 合同で過ごすクラス（同じクラスとして扱う組み合わせ）
function mergedClsHTML(r) {
  const all = [...new Set((S.boot.staff || []).map(s => String(s.担当クラス || '').trim()).filter(Boolean))];
  const groups = Array.isArray(r.合同クラス) ? r.合同クラス : [];
  return `<div class="rp-sub"><div class="muted" style="margin-bottom:4px">合同で過ごすクラス（同じクラスとして扱います）</div>
    ${groups.map((g, i) => `<div class="rp-merge">${all.map(c => `<button class="chip chip-xs ${(g || []).includes(c) ? 'on' : ''}" onclick="rpToggle('合同クラス.${i}', '${esc(c)}')">${esc(c)}</button>`).join('')}
      <button class="icon-btn" title="この組み合わせを消す" onclick="RP.r.合同クラス.splice(${i},1);rpDirty();render()"><i class="ti ti-trash"></i></button></div>`).join('')}
    <button class="btn btn-ghost btn-sm" onclick="(RP.r.合同クラス=RP.r.合同クラス||[]).push([]);rpDirty();render()"><i class="ti ti-plus"></i>合同のクラスを追加</button></div>`;
}

// Claude に頼んで自動作成に組み込んだルールのうち、画面に切りかえのないもの（[内容, 出す欄]）。新しく組み込んだら、ここに足す
// 出す欄：'早番・遅番' / '番の組み方' / '園児数' / '希望・休み'（その他のルールの下）。画面にチェックや設定があるものは、その設定がルールそのものなので書かない
function builtinHTML(card) {
  const l = BUILTIN_RULES.filter(x => x[1] === card); if (!l.length) return '';
  return `<div class="rp-builtin"><div class="rp-builtin-h"><i class="ti ti-robot"></i>このほかに自動作成で守っていること</div><ul>${l.map(x => `<li>${esc(x[0])}</li>`).join('')}</ul></div>`;
}
const BUILTIN_RULES = [
  ['早番・遅番は、決めた人数より多く入れない', '早番・遅番'],
  ['早番に入れなかった人は、足りない時間帯を埋める番（3〜5番）に回す', '早番・遅番'],
  ['次の日に早番の希望がある人は、前の日を遅番にしない', '早番・遅番'],
  ['休みの前後は、日曜・祝日（休園日）の前後は考えない（×・休・有・夏季だけ）', '番の組み方'],
  ['職員の子どもが親と一緒に降園する分、園児の数を減らして考える（職員の個人条件「園に通っている子ども」）', '園児数'],
  ['「希望・連絡」に書かれた日付の希望（早番・遅番・○番・休み・有給・○時まで など）を守る', '希望・休み'],
  ['番や時間の希望がある日は、なるべく休みにしない', '希望・休み'],
  ['同じクラス（合同クラスを含む）の人どうしの休みを、同じ日に重ねない（できるだけ）', '希望・休み'],
  ['平日の休みは、すでに休み（希望休・有給を含む）の人が多い日を避けて、まんべんなく入れる（配置に数えない加算の人も）', '希望・休み'],
  ['土曜の休みを、みんなにまんべんなく入れる', '希望・休み'],
];

// ---------- 個人の設定（一覧で見る・その場で変える） ----------
function personalHTML(pats) {
  const staff = S.boot.staff || [], conds = S.boot.conds || {};
  const WDs = ['日', '月', '火', '水', '木', '金', '土'];
  const rows = staff.map((st, i) => {
    if (onLeave(st.id, conds)) return "";   // 休職中の人は出さない
    const c = Object.assign({ 入れる番: [], 固定休: [] }, conds[st.id] || {});
    const satOff = c.固定休.includes(6);
    const fx = c.固定休.filter(d => d !== 6);
    const memo = (c.メモ || '').trim();
    const dash = '<span class="muted">—</span>';
    const wdr = (((typeof RP !== 'undefined' && RP.r) || S.boot.rules || {}).細かいルール || []).filter(r => r.種類 === '曜日の番' && !r.無効 && (r.職員 || []).includes(st.id) && (r.曜日 || []).length)
      .map(r => `${r.曜日.slice().sort().map(d => WDs[d]).join('')}→${r.番}${r.レベル === '必須' ? '' : '<span class="muted">(できれば)</span>'}`);
    return `<tr>
      <td class="pc-name"><b>${esc(st.職員名)}</b><div class="muted">${esc([staffPlaceText(st), st.雇用形態].filter(Boolean).join('・'))}</div></td>
      <td><select class="input" onchange="rpCondRun(${i},this.value)">${condRunOptions(c)}</select></td>
      <td><select class="input" onchange="rpCondSat(${i},this.value)">${condSatOptions(c)}</select></td>
      <td class="pc-memo" title="${esc((c.加算 || []).join('、'))}">${(c.加算 || []).length ? esc(c.加算.join('・')) : dash}</td>
      <td>${c.入れる番.length ? esc(c.入れる番.join('・')) : '<span class="muted">すべて</span>'}</td>
      <td class="pc-wdr">${wdr.length ? wdr.join('<br>') : dash}</td>
      <td>${fx.length ? fx.map(d => WDs[d]).join('・') : dash}</td>
      <td>${c.公休数 !== undefined && c.公休数 !== '' ? esc(c.公休数) + '日' : dash}</td>
      <td>${c.月時間下限 || c.月時間上限 ? `${c.月時間下限 ? esc(c.月時間下限) + 'h〜' : '〜'}${c.月時間上限 ? esc(c.月時間上限) + 'h' : ''}` : dash}</td>
      <td>${c.月給与上限 ? Number(c.月給与上限).toLocaleString() + '円まで' : dash}</td>
      <td class="pc-memo" title="${esc(memo)}">${memo ? esc(memo) : dash}</td>
      <td><button class="btn btn-ghost btn-sm" onclick="openCondSheet('${esc(st.id)}')"><i class="ti ti-pencil"></i>くわしく</button></td></tr>`;
  }).join('');
  return `<div class="rp-card"><h4><i class="ti ti-users"></i>職員ごとの設定（${staff.length}人）</h4>
    <div class="note" style="margin-bottom:8px">「連勤」「土曜出勤」はこの表で変えられます（すぐ保存）。入れる番・曜日の番・固定休・時間・給与・この人のルールは「くわしく」から、加算は職員タブの各職員から変えます。</div>
    <div class="tbl-wrap"><table class="rp-tbl pc-tbl"><thead><tr><th>職員</th><th>連勤</th><th>土曜出勤</th><th>加算</th><th>入れる番</th><th>曜日の番</th><th>固定休</th><th>公休数</th><th>月の労働時間</th><th>給与の上限</th><th>この人のルール</th><th></th></tr></thead>
    <tbody>${rows || '<tr><td colspan="12" class="muted">職員がいません</td></tr>'}</tbody></table></div></div>`;
}
async function rpCondSave(i, fn) {
  const st = (S.boot.staff || [])[i]; if (!st) return;
  const conds = S.boot.conds = S.boot.conds || {};
  const c = JSON.parse(JSON.stringify(Object.assign({ 入れる番: [], 固定休: [] }, conds[st.id] || {})));
  fn(c);
  Object.keys(c).forEach(k => { if (c[k] === '') delete c[k]; });
  const prev = conds[st.id];
  conds[st.id] = c;   // 先に反映（続けて変えても前の変更が消えないように）
  try {
    await ShiftAPI.saveCond(st.id, c);
    if (SH.data) { (SH.data.conds = SH.data.conds || {})[st.id] = c; reEval(); }
    toast(`${st.職員名}さんの設定を保存しました`);
  } catch (e) { conds[st.id] = prev; handleError(e); }
  render();
}
function rpCondSet(i, key, val) { return rpCondSave(i, c => { c[key] = val; }); }
function rpCondRun(i, key) { return rpCondSave(i, c => condRunApply(c, key)); }
function rpCondSat(i, key) { return rpCondSave(i, c => condSatApply(c, key)); }

// ---------- 加算（児童育成協会）の一覧 ----------
function kasanCardHTML() {
  const l = RP.r.加算一覧 || [];
  return `<div class="rp-card"><h4><i class="ti ti-award"></i>加算（児童育成協会・企業主導型保育事業）</h4>
    <div class="note" style="margin-bottom:8px">職員ごとに印をつける加算の一覧です。職員の編集画面（職員タブ）で、あてはまる加算を選べます。この園で使う加算に合わせて、足したり消したりしてください。名前や種類は、最新の助成要領で確認してください。</div>
    <div class="kasan-list">${l.map((k, i) => `<span class="kasan-item">${esc(k)}<button class="icon-btn" title="消す" onclick="RP.r.加算一覧.splice(${i},1);rpDirty();render()"><i class="ti ti-x"></i></button></span>`).join('') || '<span class="muted">ありません</span>'}</div>
    <div class="rp-inline" style="margin-top:8px"><input class="input" id="kasanNew" placeholder="例：1歳児配置改善加算" style="max-width:320px" onkeydown="if(event.key==='Enter')rpKasanAdd()">
      <button class="btn btn-ghost btn-sm" onclick="rpKasanAdd()"><i class="ti ti-plus"></i>追加</button>
      <span class="sh-spacer"></span><button class="btn btn-ghost btn-sm" onclick="rpKasanReset()">最初の一覧に戻す</button></div>
    <div class="note" style="margin-top:6px">3歳児・4歳以上児・1歳児の配置改善加算は、職員ごとではなく「配置基準」の人数（児童○人に1人）で設定します。</div></div>`;
}
function rpKasanAdd() {
  const el = document.getElementById('kasanNew'); const v = (el.value || '').trim(); if (!v) return;
  const l = RP.r.加算一覧 = RP.r.加算一覧 || [];
  if (!l.includes(v)) l.push(v);
  rpDirty(); render();
}
function rpKasanReset() {
  if (!confirm('加算の一覧を最初の内容に戻しますか？（職員につけた印は消えません）')) return;
  RP.r.加算一覧 = ShiftRules.mergeRules(null).加算一覧; rpDirty(); render();
}

// ---------- 勤務パターン（番の時間）。押すと編集の画面。保存はすぐ（ルールの「保存する」とは別） ----------
function patternCardHTML() {
  const pats = S.boot.patterns || [];
  const tile = p => `<button class="pat-tile ${p.種別 === '勤務' ? '' : 'rest'}" onclick="rpOpenPattern('${esc(p.id)}')">
      <span><b>${esc(p.記号)}</b>${p.遅番フラグ ? '<span class="badge b-role">遅番</span>' : ''}</span>
      <span class="pt-time">${p.開始 ? esc(p.開始.replace(/^0/, '')) + '〜' + esc(String(p.終了 || '').replace(/^0/, '')) : esc(p.種別)}</span>
      ${p.実働時間 ? `<span class="pt-h">実働${esc(p.実働時間)}h</span>` : ''}</button>`;
  return `<div class="rp-card"><h4><i class="ti ti-clock"></i>勤務パターン（番の時間）<span class="sh-spacer"></span>
      <button class="btn btn-ghost btn-sm" onclick="rpOpenPattern('')"><i class="ti ti-plus"></i>勤務パターンを追加</button></h4>
    ${pats.length ? `<div class="pat-tiles">${pats.map(tile).join('')}</div>`
      : `<div class="note" style="margin-bottom:8px">まだありません。たの津の勤務表（1番〜10番・6h/7h勤務・休・×・有・半）を初期データとして入れられます。</div>
         <button class="btn btn-green btn-sm" onclick="seedPatternsBtn(this)"><i class="ti ti-wand"></i>初期パターンを入れる</button>`}
    <div class="note" style="margin-top:6px">押すと、時間・実働・種別を変えられます。勤務パターンは押した画面の「保存」ですぐ保存されます（このページの「保存する」とは別です）。</div></div>`;
}
function rpOpenPattern(id) {
  if (RP.dirty) { toast('先にルールの「保存する」を押してください'); return; }
  openPatternSheet(id);
}

// ---------- 職員が出せる希望の種類（園ごと。ルールJSON「希望の種類」） ----------
function wishTypesHTML() {
  if (!Array.isArray(RP.r.希望の種類)) RP.r.希望の種類 = WISH_DEFAULT.slice();
  const on = RP.r.希望の種類;
  return `<div class="rp-card"><h4><i class="ti ti-calendar-heart"></i>職員が出せる希望の種類</h4>
    <div class="chips">${WISH_OPTS.map(o => `<button class="chip ${on.includes(o.k) ? 'on' : ''}" onclick="rpToggle('希望の種類', '${o.k}');render()"><i class="ti ${o.icon}"></i> ${o.label}</button>`).join('')}</div>
    <div class="note" style="margin-top:6px">選んだものが、「希望提出」の画面のボタンに並びます（この園の職員だけ）。早番・遅番の希望は、自動作成で上の「早番・遅番」の番に入れます（遅番は遅番の印のある番ならどれでもOK）。</div></div>`;
}

// ---------- 番の組み方（早番・遅番以外）・休みの前後 ----------
function comboHTML(pats) {
  const r = RP.r, list = r.番の組み方 || [], ba = r.休みの前後 || {};
  const opt = (vals, cur) => vals.map(v => { const [val, lbl] = Array.isArray(v) ? v : [v, v]; return `<option value="${esc(val)}" ${String(val) === String(cur) ? 'selected' : ''}>${esc(lbl)}</option>`; }).join('');
  const col = type => {
    const items = list.map((x, i) => ({ x, i })).filter(o => o.x.曜日 === type);
    const rows = items.map(({ x, i }) => `<tr>
        <td><select class="input" onchange="rpComboSet(${i},'優先',Number(this.value))">${opt([1, 2, 3, 4, 5, 6].map(n => [n, `第${n}優先`]), x.優先 || 1)}</select></td>
        <td><div class="rp-inline"><select class="input" style="width:72px" onchange="rpComboSet(${i},'番',this.value)">${opt(pats.map(p => p.記号), x.番)}</select> 番</div></td>
        <td><div class="rp-inline"><input class="input" type="number" min="1" style="width:64px" value="${esc(x.人数)}" onchange="rpComboSet(${i},'人数',Number(this.value))"> 人</div></td>
        <td><button class="icon-btn" title="削除" onclick="RP.r.番の組み方.splice(${i},1);rpDirty();render()"><i class="ti ti-trash"></i></button></td></tr>`).join('');
    const tiers = {};
    items.forEach(({ x }) => { (tiers[x.優先 || 1] = tiers[x.優先 || 1] || []).push(`${x.番}番${x.人数}人`); });
    const summary = Object.keys(tiers).sort((a, b) => a - b).map(k => `<b>第${k}優先</b> ${tiers[k].join('・')}`).join(' → ');
    const b = ba[type] || {};
    const chk = (key, label, note) => `<label class="ba-opt"><input type="checkbox" ${b[key] ? 'checked' : ''} onchange="rpBaSet('${type}','${key}',this.checked)"> <b>${label}</b> <span class="muted">${note}</span></label>`;
    const other = type === '平日' ? '土曜' : '平日';
    const late = type === '平日' ? r.遅番.平日 : r.遅番.土曜;
    return `<div class="combo-col">
      <div class="combo-head"><b>${type}</b><span class="muted">（早番 ${esc(r.早番.番)}番・遅番 ${esc(late)}番のほか）</span>
        <span class="sh-spacer"></span><button class="btn btn-ghost btn-sm" onclick="rpComboCopy('${other}','${type}')" title="${other}の内容をここに写す"><i class="ti ti-copy"></i>${other}と同じにする</button></div>
      <div class="rp-h5">番の組み方（優先順）</div>
      ${items.length ? `<table class="rp-tbl"><thead><tr><th>優先</th><th>番</th><th>人数</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="muted" style="margin:6px 0">まだありません（足りない時間帯を見てアプリが番を選びます）</div>'}
      <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="rpComboAdd('${type}')"><i class="ti ti-plus"></i>番を追加</button>
      ${summary ? `<div class="combo-sum">${summary}</div>` : ''}
      <div class="rp-h5">休みの前後</div>
      ${chk('前日早く', '休みの前日は早番', '（無理なら、なるべく早い番）')}
      ${chk('翌日遅く', '休みの次の日は遅番', '（無理なら、なるべく遅い番）')}
    </div>`;
  };
  return `<div class="rp-card"><h4><i class="ti ti-stack-2"></i>番の組み方（早番・遅番以外）と休みの前後</h4>
    <div class="combo-cols">${col('平日')}${col('土曜')}</div>
    <label class="rp-check" style="margin-top:10px"><input type="checkbox" ${r.組み方を優先 ? 'checked' : ''} onchange="rpSet('組み方を優先', this.checked, true)"><b>番の組み方を、配置基準より優先する</b> <span class="muted">（オン：組み方どおりに入れ、配置基準が足りない日はそのまま残す。あとで手で直す。配置に数えない${esc((r.組み方に入れる加算 || []).join("・"))}の人も、組み方の人数に入れる）</span></label>
    <div class="note" style="margin-top:8px">自動作成では、早番・遅番を入れたあと、残りの出勤者を<b>第1優先から順に</b>入れます。出勤できる人が少ない日は、優先の低い番から入らなくなります。決めた人数より多く出勤している人は、足りない時間帯を見てアプリが番を選びます。配置基準が満たせないときだけ、組み方を変えることがあります（上のチェックがオンなら変えません）。<br>
      「休みの前後」は「できれば」の設定です。休みは開園日の「×・休・有・夏季」だけで、日曜・祝日（休園日）の前後は数えません。配置基準が満たせなくなる日は、その日だけ使わずに組みます。土曜の欄は、その日が土曜のときに使います（例：土曜が休みの前日なら土曜の設定）。</div>${builtinHTML('番の組み方')}</div>`;
}
const RP_DAY_ORDER = { 平日: 0, 土曜: 1 };
function rpComboSort() { RP.r.番の組み方.sort((a, b) => (RP_DAY_ORDER[a.曜日] || 0) - (RP_DAY_ORDER[b.曜日] || 0) || (a.優先 || 1) - (b.優先 || 1)); }
function rpComboSet(i, key, val) {
  RP.r.番の組み方[i][key] = val;
  if (key === '優先') rpComboSort();
  rpDirty(); render();
}
function rpComboAdd(type) {
  const l = RP.r.番の組み方 = RP.r.番の組み方 || [];
  const pats = (S.boot.patterns || []).filter(p => p.種別 === '勤務').map(p => p.記号);
  const mine = l.filter(x => x.曜日 === type);
  const used = [String(RP.r.早番.番), String(type === '土曜' ? RP.r.遅番.土曜 : RP.r.遅番.平日), ...mine.map(x => String(x.番))];
  const last = mine.length ? mine[mine.length - 1].優先 || 1 : 0;
  l.push({ 優先: Math.min(6, last + 1), 番: pats.find(p => !used.includes(String(p))) || pats[0], 人数: 1, 曜日: type });
  rpComboSort(); rpDirty(); render();
}
function rpComboCopy(from, to) {
  const l = RP.r.番の組み方 || [];
  if (l.some(x => x.曜日 === to) && !confirm(`${to}の番の組み方と休みの前後を、${from}と同じ内容に置きかえますか？`)) return;
  RP.r.番の組み方 = l.filter(x => x.曜日 !== to).concat(l.filter(x => x.曜日 === from).map(x => Object.assign({}, x, { 曜日: to })));
  const ba = RP.r.休みの前後 = RP.r.休みの前後 || {};
  ba[to] = Object.assign({}, ba[from] || {});
  rpComboSort(); rpDirty(); render();
}
function rpBaSet(type, key, val) {
  const ba = RP.r.休みの前後 = RP.r.休みの前後 || {};
  ba[type] = Object.assign({}, ba[type] || {}, { [key]: val });
  rpDirty();
}

// ---------- 園児数（在籍） ----------
function kidsHTML() {
  const r = RP.r;
  const rows = r.児童.map((c, i) => `<tr>
      <td><input class="input" value="${esc(c.クラス)}" placeholder="例：ひよこ組" onchange="rpSet('児童.${i}.クラス', this.value)"></td>
      <td><select class="input" onchange="rpSet('児童.${i}.区分', this.value)">${ShiftRules.AGE_GROUPS.map(g => `<option ${g === c.区分 ? 'selected' : ''}>${g}</option>`).join('')}</select></td>
      <td><input class="input kid-n" type="number" min="0" value="${esc(c.人数)}" oninput="rpKidNum(${i}, this.value)"> 人</td>
      <td><button class="icon-btn" title="削除" onclick="RP.r.児童.splice(${i},1);rpDirty();render()"><i class="ti ti-trash"></i></button></td></tr>`).join('');
  const total = r.児童.reduce((a, c) => a + (Number(c.人数) || 0), 0);
  return `<div class="rp-card"><h4><i class="ti ti-mood-kid"></i>クラスと在籍人数</h4>
    <div class="note" style="margin-bottom:8px"><b>クラス名</b>：園で使っているクラスの名前。<b>年齢区分</b>：配置基準の計算でどの年齢として数えるか。<b>在籍人数</b>：そのクラスに在籍している園児の数（月初の人数）。<br>
    下の「時間ごとの園児数」を登降園の記録から計算した場合、計算にはそちらを使います。ここの在籍人数は、記録がないときの見込みと、クラス名から年齢区分を判断するのに使います。</div>
    <table class="rp-tbl"><thead><tr><th>クラス名</th><th>年齢区分</th><th>在籍人数</th><th></th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td colspan="2" style="text-align:right">合計</td><td><span class="kid-total" id="kidTotal">${total}</span> 人</td><td></td></tr></tfoot></table>
    <button class="btn btn-ghost btn-sm" onclick="RP.r.児童.push({クラス:'',区分:'4歳以上',人数:0});rpDirty();render()"><i class="ti ti-plus"></i>クラスを追加</button></div>`;
}

// 在籍人数を変えたら、合計（と下の時間ごとの表）をすぐ更新する。入力中のカーソルは動かさない
function rpKidNum(i, val) {
  RP.r.児童[i].人数 = val === '' ? '' : Number(val);
  rpDirty();
  const t = document.getElementById('kidTotal');
  if (t) t.textContent = RP.r.児童.reduce((a, c) => a + (Number(c.人数) || 0), 0);
  const tbl = document.querySelector('.rp-stay');
  if (tbl) tbl.outerHTML = stayTableHTML();
}

// ---------- 時間ごとの園児数 ----------
function stayHTML() {
  const r = RP.r, st = r.滞在;
  const statLbl = { p90: '多い日に合わせる（9割の日はこの人数以下）', avg: '平均', max: 'いちばん多い日' };
  const jd = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : (d || ''); };
  const period = (st && st.期間 || '').split('〜').map(jd).join(' 〜 ').replace(/^(\d+年)(.*) 〜 \1/, '$1$2 〜 ');
  const now = ShiftRules.enrollBy(r);
  const enr = e => ShiftRules.AGE_GROUPS.map(a => `${a} ${e[a] || 0}人`).join('・');
  const src = st && st.平日
    ? `<div class="alert alert-info stay-src" style="margin:0 0 10px"><i class="ti ti-file-check"></i><div>
        <div class="stay-src-h">いま使っている登降園の記録：<b>${esc(period || '期間不明')}</b></div>
        <div class="muted">平日${st.日数 ? st.日数.平日 : '?'}日・土曜${st.日数 ? st.日数.土曜 : '?'}日分／${esc(statLbl[st.基準] || '')}${st.分け方 ? '／年齢は在籍の割合で分けた目安' : ''}${st.作成 ? `／${jd(st.作成)}に読み込み` : ''}</div>
        <label class="rp-check" style="margin-top:6px"><input type="checkbox" ${st.在籍調整 ? 'checked' : ''} onchange="rpStayAdj(this.checked)">今の在籍人数に合わせて、人数を増やす・減らす <span class="muted">（新年度などで在籍が変わったとき）</span></label>
        ${st.在籍調整 && st.在籍 ? `<div class="muted" style="font-size:12px">読み込んだときの在籍：${enr(st.在籍)}<br>今の在籍（上の「クラスと在籍人数」）：${enr(now)}<br>例：0歳が3人→6人なら、記録の0歳の人数を2倍にして計算します。記録のときにいなかった年齢は、登園率の割合で見込みます。</div>` : ''}
        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="if(confirm('記録からの計算をやめて、在籍人数×登園率で計算しますか？')){delete RP.r.滞在;rpDirty();render()}">記録を使わない（在籍人数×登園率で見込む）</button></div></div>`
    : `<div class="alert alert-warn" style="margin:0 0 10px"><i class="ti ti-info-circle"></i><div>いまは「在籍人数×登園率（下の割合）」で見込んでいます。登降園の記録（CSV）を読み込むと、実際の人数で計算できます。</div></div>`;
  return `<div class="rp-card"><h4><i class="ti ti-chart-bar"></i>時間ごとの園児数（必要な保育従事者の計算に使います）</h4>
    ${src}
    ${csvImportHTML()}
    ${stayTableHTML()}
    ${st && st.平日 && !st.在籍調整 ? '' : rateHTML()}
    ${builtinHTML('園児数')}
  </div>`;
}
function stayTableHTML() {
  const r = RP.r;
  const G = ShiftRules.AGE_GROUPS, T = ShiftRules.toMin, F = ShiftRules.fromMin;
  const s = T(r.開所), e = Math.max(T(r.閉所), T(r.土曜閉所 || r.閉所));
  if (s == null || e == null) return '';
  const times = []; for (let t = s; t + 30 <= e; t += 30) times.push(t);
  const block = (sat) => {
    const vals = times.map(t => ShiftRules.needAt(r, t, sat));
    const row = (label, fn, cls = '') => `<tr class="${cls}"><th>${label}</th>${vals.map((v, i) => `<td>${fn(v, times[i]) || ''}</td>`).join('')}</tr>`;
    return G.map(g => row(g, v => (v.groups || {})[g])).join('')
      + row('園児 合計', v => v.children, 'tot')
      + row('必要な保育従事者', v => v.need ? `<b>${v.need}</b>` : '', 'need');
  };
  return `<div class="tbl-wrap rp-stay"><table class="tbl"><thead><tr><th class="sticky">時刻</th>${times.map(t => `<th>${F(t)}</th>`).join('')}</tr></thead>
    <tbody><tr class="grp"><th colspan="${times.length + 1}">平日</th></tr>${block(false)}
    <tr class="grp"><th colspan="${times.length + 1}">土曜</th></tr>${block(true)}</tbody></table></div>`;
}
function rpStayAdj(on) {
  const st = RP.r.滞在; if (!st) return;
  st.在籍調整 = on;
  if (on && !st.在籍) st.在籍 = ShiftRules.enrollBy(RP.r);   // 以前に読み込んだ記録：今の在籍を「読み込んだときの在籍」とする
  rpDirty(); render();
}
function rateHTML() {
  const r = RP.r;
  const rows = r.登園率.map(([t, v], i) => `<span class="rate-item"><input class="input" type="time" value="${esc(t)}" onchange="RP.r.登園率[${i}][0]=this.value;rpDirty();render()">
      <input class="input" type="number" value="${esc(v)}" style="width:70px" onchange="RP.r.登園率[${i}][1]=Number(this.value);rpDirty();render()">%
      <button class="icon-btn" onclick="RP.r.登園率.splice(${i},1);rpDirty();render()"><i class="ti ti-x"></i></button></span>`).join('');
  return `<details class="rp-details"><summary>割合で見込む（記録がないとき）</summary>
    <div class="note" style="margin:6px 0">その時刻から次の時刻まで、在籍人数の何％がいるかの見込みです。</div>
    <div class="rate-list">${rows}</div>
    <button class="btn btn-ghost btn-sm" onclick="RP.r.登園率.push(['',0]);rpDirty();render()"><i class="ti ti-plus"></i>時刻を追加</button>
    <div class="rp-inline" style="margin-top:8px">土曜は平日の <input class="input" type="number" value="${esc(r.土曜登園率)}" style="width:70px" onchange="rpNum('土曜登園率', this.value, true)"> ％</div>
  </details>`;
}

// ---------- 登降園の記録（CSV）の読み込み ----------
function csvImportHTML() {
  const c = RP.csv;
  if (!c) return `<div class="csv-drop">
      <b>${RP.r.滞在 && RP.r.滞在.平日 ? '別の登降園の記録（CSV）で読み込み直す' : '登降園の記録（CSV）を読み込む'}</b>${RP.r.滞在 && RP.r.滞在.平日 ? '<span class="muted">（いまの記録と入れ替わります）</span>' : ''}　<span class="muted">複数のファイルをまとめて選べます（例：4月〜11月の8か月分）</span><br>
      <input type="file" accept=".csv,text/csv" multiple onchange="rpReadCSV(this.files)">
      <div class="note" style="margin-top:6px"><div class="csv-hint"><i class="ti ti-file-text"></i><span>入れるファイル：登降園システムの<b>「公金管理システム（ピムス）連携（月ごと・CSV）」</b>で出したCSV（1か月分ずつ。何か月分でもまとめて選べます）</span></div>1行に「日付・登園時刻・降園時刻」と、園児の名前またはクラスがあるCSVに対応しています。園児の名前などはこの画面の中だけで使い、保存するのは<b>時間ごとの人数だけ</b>です。</div></div>`;
  const cols = ['', ...c.header];
  const sel = (key, label, required) => `<label>${label}${required ? ' <span class="req">*</span>' : ''}</label>
    <select class="input" onchange="RP.csv.map.${key}=this.value;rpGuessGroups();render()">${cols.map(h => `<option value="${esc(h)}" ${h === c.map[key] ? 'selected' : ''}>${h ? esc(h) : '（なし）'}</option>`).join('')}</select>`;
  const sample = c.rows.slice(0, 4).map(r => `<tr>${c.header.map(h => `<td>${esc(r[h] || '')}</td>`).join('')}</tr>`).join('');
  const gOpts = (cur, none) => ['', ...ShiftRules.AGE_GROUPS].map(g => `<option value="${g}" ${cur === g ? 'selected' : ''}>${g || none}</option>`).join('');
  c.clsVals = Object.keys(c.groupCount).sort();
  const gmap = c.clsVals.map((v, i) => `<tr><td>${esc(v || '（空欄）')}</td><td class="muted">${c.groupCount[v]}件</td>
      <td><select class="input" onchange="RP.csv.groups[RP.csv.clsVals[${i}]]=this.value">${gOpts(c.groups[v], '数えない')}</select></td></tr>`).join('');
  // 園児の名前から年齢区分を選ぶ
  const kidsBox = () => {
    const list = c.kidList || [];
    const unset = list.filter(n => !c.kids[n]).length;
    return `<div class="note" style="margin:10px 0 6px">園児ごとに年齢区分（${ShiftRules.AGE_GROUPS.join('・')}）を選んでください。<b>選んだ内容はこのパソコンにだけ保存</b>され、次に読み込むときは自動で入ります（名前はサーバーに送りません）。<br>
      記録の期間に4月をまたぐと進級で年齢が変わるので、<b>1年度分（4月〜翌3月）ずつ</b>読み込むのがおすすめです。</div>
      <div class="rp-inline" style="margin-bottom:6px"><b>${list.length}人</b>（未選択 <span class="${unset ? 'bad' : ''}">${unset}人</span>）
        <span class="sh-spacer"></span>未選択の人をまとめて
        <select class="input" style="width:auto" id="kidBulk">${gOpts('', '数えない')}</select>
        <button class="btn btn-ghost btn-sm" onclick="rpKidBulk()">にする</button></div>
      <div class="kid-grid">${list.map((n, i) => `<div class="kid-item ${c.kids[n] ? '' : 'unset'}"><span class="kid-name" title="${esc(n)}">${esc(n)}</span><span class="muted">${c.kidCount[n]}件</span>
        <select class="input" onchange="rpKidSet(${i}, this.value)">${gOpts(c.kids[n] || '', '未選択')}</select></div>`).join('')}</div>`;
  };
  const birthSummary = () => {
    const cnt = {}; let ng = 0; const seen = new Set();
    c.rows.forEach(r => {
      const d = (c.map.date && csvDate(r[c.map.date])) || csvDate(r[c.map.in]);
      const fy = d ? (Number(d.slice(5, 7)) >= 4 ? Number(d.slice(0, 4)) : Number(d.slice(0, 4)) - 1) : '';
      const key = (r[c.map.name] || '') + '|' + r[c.map.birth] + '|' + fy;
      if (seen.has(key)) return; seen.add(key);
      const g = ageGroupByBirth(r[c.map.birth], d);
      if (g) cnt[g] = (cnt[g] || 0) + 1; else ng++;
    });
    return `<div class="note" style="margin-top:8px">読み込んだ園児の年齢区分：${ShiftRules.AGE_GROUPS.map(g => `${g} ${cnt[g] || 0}人`).join('・')}${ng ? ` <span class="bad">（生年月日か日付が読めない記録が${ng}件）</span>` : ''}。4月をまたぐ記録は、その日の年度の年齢で数えます（年度が2つあれば同じ子を2回数えています）。</div>`;
  };
  const ageBy = c.ageBy;
  const ageOpt = (v, label, ok, note) => `<label class="age-opt ${ageBy === v ? 'on' : ''} ${ok ? '' : 'dis'}"><input type="radio" name="ageBy" ${ageBy === v ? 'checked' : ''} ${ok ? '' : 'disabled'} onchange="RP.csv.ageBy='${v}';render()"> <b>${label}</b><br><span class="muted">${note}</span></label>`;
  const ageBlock = `<div class="rp-h5">年齢区分の分け方</div>
    <div class="age-opts">
      ${ageOpt('birth', '生年月日から', !!c.map.birth, c.map.birth ? `「${esc(c.map.birth)}」から、記録の日の年度（4月1日時点）の年齢で自動で分ける（おすすめ・進級も自動）` : '生年月日の列を選ぶと使えます')}
      ${ageOpt('cls', 'クラス・年齢の列から', !!c.map.cls, c.map.cls ? `「${esc(c.map.cls)}」の値で分ける` : 'CSVにクラス・年齢の列がないので使えません')}
      ${ageOpt('name', '園児ごとに選ぶ', !!c.map.name, c.map.name ? `「${esc(c.map.name)}」の名前ごとに、年齢区分を選ぶ（いちばん正確）` : '名前の列を選ぶと使えます')}
      ${ageOpt('ratio', '年齢は分けない', true, '人数だけ数えて、在籍人数の割合で年齢区分に分ける（いちばん簡単・目安）')}
    </div>
    ${ageBy === 'cls' && c.map.cls ? `<div class="note" style="margin:10px 0 4px">クラス・年齢の値を、配置基準の年齢区分に対応させてください（自動で推測しています）。</div>
      <table class="rp-tbl" style="max-width:520px"><thead><tr><th>CSVの値</th><th>件数</th><th>年齢区分</th></tr></thead><tbody>${gmap}</tbody></table>` : ''}
    ${ageBy === 'name' && c.map.name ? kidsBox() : ''}
    ${ageBy === 'birth' && c.map.birth ? birthSummary() : ''}
    ${ageBy === 'ratio' ? `<div class="note" style="margin-top:8px">在籍人数（上の表）の割合：${ShiftRules.AGE_GROUPS.map(g => `${g} ${Math.round((rpShares()[g] || 0) * 100)}%`).join('・')}。0歳が早く帰るなど、年齢による違いは反映されません。</div>` : ''}`;
  return `<div class="csv-box">
    <div class="rp-inline"><b><i class="ti ti-file-spreadsheet"></i> ${c.files.length}ファイル・${c.rows.length.toLocaleString()}行</b> <span class="muted">${esc(c.files.join('、'))}</span>
      <span class="sh-spacer"></span><button class="btn btn-ghost btn-sm" onclick="RP.csv=null;render()">やめる</button></div>
    <div class="csv-cols">
      <div class="rp-form">
        ${sel('date', '日付の列', true)}
        ${sel('in', '登園時刻の列', true)}
        ${sel('out', '降園時刻の列', false)}
        ${sel('name', '園児の名前の列', false)}
        ${sel('birth', '生年月日の列', false)}
        ${sel('cls', 'クラス・年齢の列', false)}
      </div>
      <div><div class="note">読み込んだ内容（最初の4行）</div>
        <div class="tbl-wrap" style="margin:4px 0 0;max-height:160px"><table class="tbl"><thead><tr>${c.header.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${sample}</tbody></table></div></div>
    </div>
    ${ageBlock}
    <div class="rp-inline" style="margin-top:10px">集計のしかた
      <select class="input" style="width:auto" onchange="RP.csv.stat=this.value">${[['p90', '多い日に合わせる（9割の日はこの人数以下）'], ['avg', '平均'], ['max', 'いちばん多い日']].map(([v, l]) => `<option value="${v}" ${c.stat === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn btn-green" onclick="rpApplyCSV()"><i class="ti ti-calculator"></i>計算して反映</button></div>
    <div class="note" style="margin-top:4px">配置基準はいつでも満たす必要があるので、「多い日に合わせる」をおすすめします。日曜の記録は使いません。</div>
  </div>`;
}

function decodeCSV(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
  catch (e) { return new TextDecoder('shift_jis').decode(buf); }
}
function parseCSVText(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}
const CSV_KEYS = { date: /^(?!.*(生年|誕生)).*(日付|年月日|日にち|利用日|出席日|date)/i, in: /登園|入室|来園|出席時刻|到着|開始|チェックイン|in/i, out: /降園|退園|退所|退室|帰宅|お迎え|終了|チェックアウト|out/i, cls: /クラス|組|年齢|学年|class/i, name: /園児名|児童名|氏名|名前|お名前|こども|子ども|子供|name/i, birth: /生年月日|誕生日|生年/ };
// 生年月日と記録の日付から、その年度（4月1日時点）の年齢区分を出す（4月2日生まれ〜翌4月1日生まれが同じ学年）
function ageGroupByBirth(birth, date) {
  const b = csvDate(birth); if (!b || !date) return '';
  const [by, bm, bd] = b.split('-').map(Number), [dy, dm] = date.split('-').map(Number);
  const fy = dm >= 4 ? dy : dy - 1;
  const age = Math.max(0, fy - by - ((bm > 4 || (bm === 4 && bd >= 2)) ? 1 : 0));
  return age === 0 ? '0歳' : age <= 2 ? '1・2歳' : age === 3 ? '3歳' : '4歳以上';
}
// 園児ごとの年齢区分は、このパソコンにだけ保存（名前をサーバーに送らない）
const KIDMAP_KEY = () => 'shift_kidmap_' + S.garden;
function loadKidMap() { try { return JSON.parse(localStorage.getItem(KIDMAP_KEY()) || '{}'); } catch (e) { return {}; } }
function saveKidMap(m) { localStorage.setItem(KIDMAP_KEY(), JSON.stringify(m)); }
function rpKidSet(i, g) {
  const c = RP.csv, n = c.kidList[i];
  if (g) c.kids[n] = g; else delete c.kids[n];
  const m = loadKidMap(); if (g) m[n] = g; else delete m[n]; saveKidMap(m);
  render();
}
function rpKidBulk() {
  const g = document.getElementById('kidBulk').value, c = RP.csv;
  if (!g) { toast('年齢区分を選んでください'); return; }
  const m = loadKidMap();
  c.kidList.forEach(n => { if (!c.kids[n]) { c.kids[n] = g; m[n] = g; } });
  saveKidMap(m); render();
}
function rpShares() {
  const sh = {}; let tot = 0;
  (RP.r.児童 || []).forEach(k => { if (sh[k.区分] === undefined) sh[k.区分] = 0; sh[k.区分] += Number(k.人数) || 0; tot += Number(k.人数) || 0; });
  Object.keys(sh).forEach(g => sh[g] = tot ? sh[g] / tot : 0);
  return sh;
}
function rpPrepKids() {
  const c = RP.csv;
  c.kidCount = {};
  if (!c.map.name) { c.kidList = []; return; }
  c.rows.forEach(r => { const n = (r[c.map.name] || '').replace(/\s+/g, ' ').trim(); if (n) c.kidCount[n] = (c.kidCount[n] || 0) + 1; });
  c.kidList = Object.keys(c.kidCount).sort((a, b) => a.localeCompare(b, 'ja'));
  const saved = loadKidMap();
  c.kids = c.kids || {};
  c.kidList.forEach(n => { if (!c.kids[n] && saved[n]) c.kids[n] = saved[n]; });
}
async function rpReadCSV(files) {
  if (!files || !files.length) return;
  const all = []; let header = null; const names = [];
  for (const f of files) {
    const text = decodeCSV(await f.arrayBuffer());
    const rows = parseCSVText(text);
    if (!rows.length) continue;
    // 見出しの行を探す（先頭10行のうち、項目名らしいものがある行）
    let hi = rows.slice(0, 10).findIndex(r => r.some(x => CSV_KEYS.date.test(x) || CSV_KEYS.in.test(x)));
    if (hi < 0) hi = 0;
    let h = rows[hi].map((x, i) => String(x).trim() || `列${i + 1}`);
    if (!header) header = h;
    else {
      // 2つ目以降のファイル：項目名が少し違っても（登園／登園時刻など）同じ列としてそろえる
      h = h.map(k => {
        if (header.includes(k)) return k;
        const role = ['birth', 'date', 'out', 'in', 'cls', 'name'].find(r => CSV_KEYS[r].test(k));
        return (role && header.find(x => CSV_KEYS[role].test(x))) || k;
      });
    }
    rows.slice(hi + 1).forEach(r => { const o = {}; h.forEach((k, i) => o[k] = String(r[i] == null ? '' : r[i]).trim()); all.push(o); });
    names.push(f.name);
  }
  if (!header) { toast('CSVを読み込めませんでした'); return; }
  const guess = re => header.find(h => re.test(h)) || '';
  const map = { date: guess(CSV_KEYS.date), in: guess(CSV_KEYS.in), out: guess(CSV_KEYS.out), cls: guess(CSV_KEYS.cls), name: guess(CSV_KEYS.name), birth: guess(CSV_KEYS.birth) };
  if (map.out === map.in) map.out = '';
  if (map.name === map.cls) map.cls = '';
  RP.csv = { files: names, header, rows: all, map, groups: {}, groupCount: {}, kids: {}, stat: 'p90' };
  RP.csv.ageBy = map.birth ? 'birth' : map.cls ? 'cls' : map.name ? 'name' : 'ratio';
  rpGuessGroups();
  render();
}
function toHalfWidth(s) { return String(s || '').replace(/[０-９：／．]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)); }
function guessGroup(v) {
  const s = toHalfWidth(v);
  const kid = (RP.r.児童 || []).find(c => c.クラス && s && (s === c.クラス || s.includes(c.クラス)));
  if (kid) return kid.区分;
  const m = /(\d)\s*(歳|才)/.exec(s);
  if (m) { const a = Number(m[1]); return a === 0 ? '0歳' : a <= 2 ? '1・2歳' : a === 3 ? '3歳' : '4歳以上'; }
  if (/乳児/.test(s)) return '0歳';
  return '';
}
function rpGuessGroups() {
  const c = RP.csv; c.groupCount = {};
  rpPrepKids();
  if (c.ageBy === 'birth' && !c.map.birth) c.ageBy = c.map.cls ? 'cls' : c.map.name ? 'name' : 'ratio';
  if (c.ageBy === 'cls' && !c.map.cls) c.ageBy = c.map.name ? 'name' : 'ratio';
  if (c.ageBy === 'name' && !c.map.name) c.ageBy = c.map.cls ? 'cls' : 'ratio';
  if (!c.map.cls) return;
  c.rows.forEach(r => { const v = r[c.map.cls] || ''; c.groupCount[v] = (c.groupCount[v] || 0) + 1; });
  Object.keys(c.groupCount).forEach(v => { if (c.groups[v] === undefined) c.groups[v] = guessGroup(v); });
}
function csvDate(s) {
  s = toHalfWidth(s);
  let m = /(\d{4})\s*[\/\-年.]\s*(\d{1,2})\s*[\/\-月.]\s*(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /(?:H|平成)\s*(\d{1,2})\s*[\/\-年.]\s*(\d{1,2})\s*[\/\-月.]\s*(\d{1,2})/.exec(s);
  if (m) return `${1988 + Number(m[1])}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /(?:R|令和)\s*(\d{1,2})\s*[\/\-年.]\s*(\d{1,2})\s*[\/\-月.]\s*(\d{1,2})/.exec(s);
  if (m) return `${2018 + Number(m[1])}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return null;
}
function csvTimes(s) {
  s = toHalfWidth(s);
  if (/^0?\.\d+$/.test(s)) return [Math.round(Number(s) * 1440)];   // Excelの時刻（1日＝1）
  const out = []; const re = /(\d{1,2})\s*[:時]\s*(\d{2})/g; let m;
  while ((m = re.exec(s))) out.push(Number(m[1]) * 60 + Number(m[2]));
  return out;
}
function rpApplyCSV() {
  const c = RP.csv, mp = c.map;
  if (!mp.in) { toast('登園時刻の列を選んでください'); return; }
  const by = c.ageBy;
  if (by === 'name') {
    const unset = (c.kidList || []).filter(n => !c.kids[n]).length;
    if (unset && !confirm(`年齢区分を選んでいない園児が${unset}人います。この人たちは数えずに計算しますか？`)) return;
  }
  const groupOf = (r, date) => by === 'birth' ? ageGroupByBirth(r[mp.birth], date)
    : by === 'ratio' ? ShiftRules.AGE_GROUPS[0]
    : by === 'name' ? c.kids[(r[mp.name] || '').replace(/\s+/g, ' ').trim()]
    : c.groups[r[mp.cls] || ''];
  const recs = []; let noOut = 0, noGroup = 0, bad = 0;
  const closeOf = ds => ShiftRules.toMin(new Date(ds).getDay() === 6 ? (RP.r.土曜閉所 || RP.r.閉所) : RP.r.閉所);
  c.rows.forEach(r => {
    const date = (mp.date && csvDate(r[mp.date])) || csvDate(r[mp.in]);
    const ins = csvTimes(r[mp.in]);
    if (!date || !ins.length) { bad++; return; }
    const group = groupOf(r, date);
    if (!group) { noGroup++; return; }
    let out = mp.out ? csvTimes(r[mp.out])[0] : ins[1];
    if (out == null) { out = closeOf(date); noOut++; }
    recs.push({ date, group, in: ins[0], out });
  });
  const stay = ShiftRules.stayFromRecords(recs, c.stat, by === 'ratio' ? rpShares() : null);
  if (!stay) { toast('使える記録がありませんでした。列の選び方を確認してください'); return; }
  stay.作成 = new Date().toISOString().slice(0, 10);
  stay.在籍 = ShiftRules.enrollBy(RP.r);   // 読み込んだときの在籍（あとで在籍が変わったら、この比で調整できる）
  stay.在籍調整 = true;
  RP.r.滞在 = stay;
  RP.csv = null;
  rpDirty();
  render();
  const msg = [`${recs.length.toLocaleString()}件の記録から計算しました（平日${stay.日数.平日}日・土曜${stay.日数.土曜}日）`];
  if (noOut) msg.push(`降園時刻がない${noOut}件は閉所まで在園として数えました`);
  if (noGroup) msg.push(`年齢区分を選んでいない${noGroup}件は除きました`);
  if (bad) msg.push(`登園時刻がない（欠席など）か日付が読めない${bad}行は除きました`);
  toast(msg.join('。') + '。内容を確認して「保存する」を押してください');
}

// ---------- 細かいルール（定型） ----------
function customRulesHTML() {
  const list = RP.r.細かいルール || [];
  const pats = (S.boot.patterns || []).filter(p => p.種別 === '勤務').map(p => p.記号);
  const staff = S.boot.staff || [];
  const P = i => `細かいルール.${i}`;
  const sel = (path, val, opts) => `<select class="input rp-s" onchange="rpSet('${path}', this.value)">${opts.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`;
  const n = (path, val) => `<input class="input rp-n" type="number" min="0" value="${esc(val == null ? '' : val)}" onchange="rpNum('${path}', this.value)">`;
  const wd = (i, arr) => `<span class="rp-wd">${WD_S.map((w, k) => `<button class="chip chip-xs ${(arr || []).includes(k) ? 'on' : ''}" onclick="rpToggle('${P(i)}.曜日', ${k})">${w}</button>`).join('')}</span>`;
  const people = (i, arr) => `<span class="rp-people">${staff.map(s => `<button class="chip chip-xs ${(arr || []).includes(s.id) ? 'on' : ''}" onclick="rpToggle('${P(i)}.職員', '${esc(s.id)}')">${esc(s.職員名)}</button>`).join('')}</span>`;
  const rows = list.map((r, i) => {
    let body = '';
    if (r.種類 === '番の人数') {
      body = `${wd(i, r.曜日)}<span class="muted">（えらばない＝毎日）</span>の ${sel(P(i) + '.番', r.番, pats)} 番の ${sel(P(i) + '.対象', r.対象 || '全員', [['全員', '人数'], ['保育士', '保育士の数']])} が ${n(P(i) + '.人数', r.人数)} 名 ${sel(P(i) + '.比較', r.比較 || '以上', ['以上', '以下', 'ちょうど'])}`;
    } else if (r.種類 === '時間帯の人数') {
      body = `${wd(i, r.曜日)}<span class="muted">（えらばない＝毎日）</span>の <input class="input rp-t" type="time" value="${esc(r.開始 || '')}" onchange="rpSet('${P(i)}.開始', this.value)">〜<input class="input rp-t" type="time" value="${esc(r.終了 || '')}" onchange="rpSet('${P(i)}.終了', this.value)"> は ${sel(P(i) + '.対象', r.対象 || '保育従事者', ['保育従事者', '保育士', '全職員'])} が ${n(P(i) + '.人数', r.人数)} 名以上`;
    } else if (r.種類 === '同時に休まない') {
      body = `${people(i, r.職員)}<br>のうち、同じ日に休めるのは ${n(P(i) + '.人数', r.人数 == null ? 1 : r.人数)} 名まで <span class="muted">（休・×・有給などすべての休み）</span>`;
    } else if (r.種類 === '番の回数') {
      body = `${people(i, r.職員)}<span class="muted">（えらばない＝全員）</span><br>の ${sel(P(i) + '.番', r.番, [['遅番', '遅番（すべて）'], ...pats.map(p => [p, p + '番'])])} が、ひと月に ${n(P(i) + '.人数', r.人数)} 回 ${sel(P(i) + '.比較', r.比較 || '以下', ['以下', '以上'])}`;
    } else if (r.種類 === '同じ番の連続') {
      body = `${people(i, r.職員)}<span class="muted">（えらばない＝全員）</span><br>は、${sel(P(i) + '.番', r.番, pats.map(p => [p, p + '番']))} を続けて ${n(P(i) + '.日数', r.日数 == null ? 2 : r.日数)} 日まで <span class="muted">（それより多く続けない）</span>`;
    } else if (r.種類 === '番の優先') {
      body = `どちらでもよいときは、${sel(P(i) + '.後', r.後, pats.map(p => [p, p + '番']))} より ${sel(P(i) + '.先', r.先, pats.map(p => [p, p + '番']))} を先に使う <span class="muted">（配置基準が足りないときは、そちらを優先）</span>`;
    } else if (r.種類 === '曜日の番') {
      body = `${people(i, r.職員)}<br>は、${wd(i, r.曜日)} は ${sel(P(i) + '.番', r.番, pats.map(p => [p, p + '番']))} にする`;
    } else if (r.種類 === '休みにしない日') {
      const tgt = r.対象 || '日にち';
      const which = tgt === '曜日' ? wd(i, r.曜日) : tgt === '日にち' ? `<span class="rp-wd">${Array.from({ length: 31 }, (_, k) => k + 1).map(d => `<button class="chip chip-xs ${(r.日 || []).map(Number).includes(d) ? 'on' : ''}" onclick="rpToggle('${P(i)}.日', ${d})">${d}</button>`).join('')}</span>` : '';
      body = `${sel(P(i) + '.対象', tgt, [['日にち', '毎月の決まった日'], ['曜日', '決まった曜日'], ['行事の日', '行事のある日'], ['行事の前の日', '行事の前の日']])} ${which}<br>は、${people(i, r.職員)}<span class="muted">（えらばない＝全員）</span> を休みにしない <span class="muted">（自動の「休」を入れない。×・有給などの希望はそのまま）</span>`;
    }
    return `<div class="cr-row ${r.無効 ? 'off' : ''}">
      <div class="cr-kind">${esc(r.種類)}</div>
      <div class="cr-body">${body}</div>
      <div class="cr-side">${sel(P(i) + '.レベル', r.レベル || '必須', [['必須', '必ず守る（赤）'], ['注意', 'できれば（黄）']])}
        <label class="cr-chk"><input type="checkbox" ${r.無効 ? '' : 'checked'} onchange="rpSet('${P(i)}.無効', !this.checked, true)">使う</label>
        <button class="icon-btn" title="削除" onclick="RP.r.細かいルール.splice(${i},1);rpDirty();render()"><i class="ti ti-trash"></i></button></div>
    </div>`;
  }).join('');
  const add = {
    '番の人数': '例：土曜の7番は保育士2名以上',
    '時間帯の人数': '例：16:00〜18:00は保育士3名以上',
    '同時に休まない': '例：主任と副主任は同じ日に休まない',
    '番の回数': '例：遅番は月6回まで',
    '同じ番の連続': '例：8番は続けて2日まで',
    '番の優先': '例：3番より5番を先に使う',
    '曜日の番': '例：○○さんは月・火・水は5番',
    '休みにしない日': '例：行事の前の日は全員出勤',
  };
  return `<div class="rp-card"><h4><i class="ti ti-list-check"></i>細かいルール（自動でチェック・自動作成に反映）</h4>
    ${rows || '<div class="empty" style="padding:14px">まだありません。下のボタンから追加してください。</div>'}
    <div class="cr-add">${RULE_TYPES.map(t => `<button class="btn btn-ghost btn-sm" onclick="rpAddRule('${t}')" title="${esc(add[t])}"><i class="ti ti-plus"></i>${t}<span class="muted" style="font-weight:400">　${esc(add[t])}</span></button>`).join('')}</div>
    <div class="cr-save"><span class="muted">① 上のボタンで種類を追加 → ② 人・曜日・番などを選ぶ → ③「保存する」で登録（次の自動作成から使われます）</span>
      <button class="btn ${RP.dirty ? 'btn-primary' : 'btn-ghost'} btn-sm" onclick="rpSave()" ${RP.dirty ? '' : 'disabled'}><i class="ti ti-device-floppy"></i>${RP.dirty ? '保存する' : '保存済み'}</button></div>
  </div>`;
}
function rpAddRule(kind) {
  const pats = (S.boot.patterns || []).filter(p => p.種別 === '勤務').map(p => p.記号);
  const base = { 種類: kind, レベル: '必須' };
  if (kind === '番の人数') Object.assign(base, { 曜日: [], 番: pats[0] || '1', 対象: '全員', 人数: 1, 比較: '以上' });
  if (kind === '時間帯の人数') Object.assign(base, { 曜日: [], 開始: '16:00', 終了: '18:00', 対象: '保育士', 人数: 2 });
  if (kind === '同時に休まない') Object.assign(base, { 職員: [], 人数: 1 });
  if (kind === '番の回数') Object.assign(base, { 職員: [], 番: '遅番', 人数: 6, 比較: '以下' });
  if (kind === '同じ番の連続') Object.assign(base, { 職員: [], 番: pats.includes('8') ? '8' : pats[pats.length - 1] || '1', 日数: 2 });
  if (kind === '番の優先') Object.assign(base, { 先: pats.includes('5') ? '5' : pats[0] || '1', 後: pats.includes('3') ? '3' : pats[1] || '2', レベル: '注意' });
  if (kind === '曜日の番') Object.assign(base, { 職員: [], 曜日: [], 番: pats[0] || '1' });
  if (kind === '休みにしない日') Object.assign(base, { 対象: '行事の前の日', 日: [], 曜日: [], 職員: [] });
  (RP.r.細かいルール = RP.r.細かいルール || []).push(base);
  rpDirty(); render();
}
