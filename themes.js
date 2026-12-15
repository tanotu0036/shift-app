// アプリの色（端末ごと・localStorage shift_theme）。index.html の <head> で読み込み、画面が出る前に色を付ける。
// v: CSSの色の変数を上書きする。カレンダー用の変数（html.themed のときだけ使う）:
//   --cw/--cwb 平日のマス・枠, --co/--cob/--cot 休日のマス・枠・文字, --cr マスの角, --cbw 枠の太さ,
//   --p0〜--p6 曜日の見出しの札（0=日）, --ev 行事の札, --pr/--prs 提出ボタン, --nav 下のタブの選択色,
//   --on-gr メインの色の上の文字, --paid 有給の印
const THEMES = [
  { id: '', name: 'いつもの色', sw: ['#6A8F6A', '#D85A30'] },
  { id: 'E', name: '白×ピンク', sw: ['#6A8F6A', '#F6D9CE'], v: {
    '--cw': '#FFFFFF', '--cwb': '#C0CDB8', '--co': '#F6D9CE', '--cob': '#EDBFAE', '--cot': '#B4482A' } },
  { id: 'F', name: 'さくら', sw: ['#C96B8A', '#FCE4EC'], v: {
    '--gr': '#C96B8A', '--gr2': '#A84F6D', '--gr-l': '#FCEAF0', '--gr-b': '#F6C9D8', '--rd': '#C2416B', '--rd-l': '#FCE4EC', '--rd-b': '#F6C9D8',
    '--bl': '#4A78B0', '--gd-l': '#FFF2BF', '--bg': '#FFFFFF', '--bg2': '#FFFFFF', '--bg3': '#F7F0F3',
    '--tx': '#3B3340', '--tx2': '#8A7F8E', '--tx3': '#B8AFBB', '--br': '#EDE6EA', '--br2': '#E0D4DA',
    '--cw': '#FFFFFF', '--cwb': '#EDE6EA', '--co': '#FCE4EC', '--cob': '#F6C9D8', '--cot': '#B0436A', '--ev': '#FFF2BF' } },
  { id: 'G', name: '水色', sw: ['#3F7CAC', '#FBE3E1'], v: {
    '--gr': '#3F7CAC', '--gr2': '#2F6390', '--gr-l': '#E3EEF7', '--gr-b': '#9FC1DD', '--rd': '#C0453A', '--rd-l': '#FBE3E1', '--rd-b': '#F1C3BF',
    '--bl': '#2F6FA8', '--gd-l': '#FFF0C2', '--bg': '#E8F1F8', '--bg2': '#FFFFFF', '--bg3': '#DCE8F2',
    '--tx': '#24384A', '--tx2': '#5D7486', '--tx3': '#9AAAB8', '--br': '#CFDDE9', '--br2': '#B9CCDD',
    '--cw': '#FFFFFF', '--cwb': '#CFDDE9', '--co': '#FBE3E1', '--cob': '#F1C3BF', '--cot': '#B23B32', '--ev': '#FFF0C2' } },
  { id: 'H', name: 'ネイビー', sw: ['#22304A', '#E9E2F2'], v: {
    '--gr': '#22304A', '--gr2': '#141E30', '--gr-l': '#E8EBF2', '--gr-b': '#9AA6BE', '--rd': '#B03A5B', '--rd-l': '#F6E3EA', '--rd-b': '#E2AFC0',
    '--bl': '#2F5E9E', '--gd-l': '#F3E7C4', '--bg': '#F7F4EC', '--bg2': '#FFFFFF', '--bg3': '#ECE7DA',
    '--tx': '#22304A', '--tx2': '#6B7385', '--tx3': '#A3A9B5', '--br': '#DCD6C8', '--br2': '#CBC3B2',
    '--cw': '#FFFFFF', '--cwb': '#DCD6C8', '--co': '#E9E2F2', '--cob': '#D2C6E4', '--cot': '#7A3B8F', '--ev': '#F3E7C4' } },
  { id: 'I', name: 'ミント', sw: ['#2E8C6A', '#FFF1CC'], v: {
    '--gr': '#2E8C6A', '--gr2': '#1F6E52', '--gr-l': '#E0F2EA', '--gr-b': '#9FD3BC', '--rd': '#C0592B', '--rd-l': '#FDE9DE', '--rd-b': '#F2B899',
    '--bl': '#2F6FA8', '--gd-l': '#FDE2D6', '--bg': '#E6F4EE', '--bg2': '#FFFFFF', '--bg3': '#D6ECE2',
    '--tx': '#1F4A3C', '--tx2': '#5D7F72', '--tx3': '#9AB5AA', '--br': '#C6E3D6', '--br2': '#ADD5C3',
    '--cw': '#FFFFFF', '--cwb': '#C6E3D6', '--co': '#FFF1CC', '--cob': '#F1D98A', '--cot': '#A1591A', '--ev': '#FDE2D6' } },
  { id: 'J', name: 'シンプル', sw: ['#444444', '#FFE4D1'], v: {
    '--gr': '#444444', '--gr2': '#222222', '--gr-l': '#EEEEEE', '--gr-b': '#BBBBBB', '--rd': '#D2541B', '--rd-l': '#FFE9DC', '--rd-b': '#F4B48C',
    '--bl': '#2F6FA8', '--gd-l': '#E8EEF9', '--bg': '#EFEFEF', '--bg2': '#FFFFFF', '--bg3': '#E4E4E4',
    '--tx': '#2B2B2B', '--tx2': '#777777', '--tx3': '#AAAAAA', '--br': '#DDDDDD', '--br2': '#CCCCCC',
    '--cw': '#FFFFFF', '--cwb': '#DDDDDD', '--co': '#FFE4D1', '--cob': '#F4B48C', '--cot': '#B24A12', '--ev': '#E8EEF9' } },
  { id: 'K', name: 'クレヨン', sw: ['#F4B740', '#FFE1E1'], v: {
    '--gr': '#F4B740', '--gr2': '#D99A1E', '--gr-l': '#FFF3D1', '--gr-b': '#F3D98A', '--rd': '#C2484E', '--rd-l': '#FFE1E1', '--rd-b': '#F8C4C4',
    '--bl': '#3E74B8', '--gd-l': '#D9F2D0', '--bg': '#FFF8E7', '--bg2': '#FFFFFF', '--bg3': '#F7EBCB',
    '--tx': '#5A4632', '--tx2': '#9A8468', '--tx3': '#C2B49C', '--br': '#F3E2B8', '--br2': '#E8D199', '--on-gr': '#5A3B00',
    '--cw': '#FFFFFF', '--cwb': '#F3E2B8', '--co': '#FFE1E1', '--cob': '#F8C4C4', '--cot': '#C2484E', '--cr': '14px', '--cbw': '2px', '--ev': '#D9F2D0',
    '--p0': '#FFD3D3', '--p1': '#FFE9A8', '--p2': '#FFE9A8', '--p3': '#FFE9A8', '--p4': '#FFE9A8', '--p5': '#FFE9A8', '--p6': '#CFE6FF' } },
  { id: 'L', name: 'パステル', sw: ['#9B84D9', '#FFE3EE'], v: {
    '--gr': '#9B84D9', '--gr2': '#7E66C2', '--gr-l': '#F1ECFC', '--gr-b': '#D9CBF5', '--rd': '#C24479', '--rd-l': '#FFE3EE', '--rd-b': '#FBC6DA',
    '--bl': '#4A78B0', '--gd-l': '#FFF6B8', '--bg': '#FBF7FF', '--bg2': '#FFFFFF', '--bg3': '#F0E9FA',
    '--tx': '#4A4060', '--tx2': '#8D84A3', '--tx3': '#B8B1C8', '--br': '#ECE4FA', '--br2': '#DCD0F2',
    '--cw': '#FFFFFF', '--cwb': '#ECE4FA', '--co': '#FFE3EE', '--cob': '#FBC6DA', '--cot': '#C24479', '--cr': '12px', '--cbw': '2px', '--ev': '#FFF6B8',
    '--p0': '#FFE3EE', '--p1': '#FFDCDC', '--p2': '#FFE9C7', '--p3': '#FFF6B8', '--p4': '#D9F5D6', '--p5': '#D3ECFF', '--p6': '#E3DAFB' } },
  { id: 'M', name: 'はっぱ', sw: ['#6FAE4E', '#FFE6D2'], v: {
    '--gr': '#6FAE4E', '--gr2': '#568F3A', '--gr-l': '#E2F3D5', '--gr-b': '#A9D68C', '--rd': '#C2601E', '--rd-l': '#FFE6D2', '--rd-b': '#FFC79E',
    '--bl': '#3B78A8', '--gd-l': '#FFF3B5', '--bg': '#F3F9EC', '--bg2': '#FFFFFF', '--bg3': '#E4F0D8',
    '--tx': '#34502A', '--tx2': '#6F8A61', '--tx3': '#A3B699', '--br': '#D3EBC2', '--br2': '#BCDDA5',
    '--cw': '#FFFFFF', '--cwb': '#D3EBC2', '--co': '#FFE6D2', '--cob': '#FFC79E', '--cot': '#C2601E', '--cr': '14px', '--cbw': '2px', '--ev': '#FFF3B5',
    '--p0': '#FFE6D2', '--p1': '#E2F3D5', '--p2': '#E2F3D5', '--p3': '#E2F3D5', '--p4': '#E2F3D5', '--p5': '#E2F3D5', '--p6': '#D6EBFA' } },
  { id: 'N', name: 'つみき', sw: ['#E85D5D', '#2D6FB5'], v: {
    '--gr': '#E85D5D', '--gr2': '#C94545', '--gr-l': '#FFECEC', '--gr-b': '#F29B9B', '--rd': '#D9483B', '--rd-l': '#FFE9E6', '--rd-b': '#F29B9B',
    '--bl': '#2D6FB5', '--gd': '#E0B220', '--gd-l': '#FFF4C2', '--bg': '#FFFDF7', '--bg2': '#FFFFFF', '--bg3': '#F3EFE3',
    '--tx': '#333333', '--tx2': '#6B6B6B', '--tx3': '#A8A8A8', '--br': '#E6E1D3', '--br2': '#D8D2C2',
    '--cw': '#FFFFFF', '--cwb': '#E6E1D3', '--co': '#FFD9D9', '--cob': '#F29B9B', '--cot': '#B52E2E', '--cr': '8px', '--cbw': '2px', '--ev': '#CDEFD9',
    '--pr': '#2D6FB5', '--prs': '#1F5590', '--nav': '#2D6FB5',
    '--p0': '#F7A8A8', '--p1': '#FCE38A', '--p2': '#FCE38A', '--p3': '#FCE38A', '--p4': '#FCE38A', '--p5': '#FCE38A', '--p6': '#9FD0F5' } },
];
const THEME_KEYS = [...new Set(THEMES.flatMap(t => Object.keys(t.v || {})))];
// まだ色を選んでいない端末は「クレヨン」。「いつもの色」を選んだら 'none' を保存する
const DEFAULT_THEME = 'K';
function appTheme() {
  let id = localStorage.getItem('shift_theme');
  if (id === null) return DEFAULT_THEME;
  if (id === 'none') return '';
  if (id === 'tsumiki') { id = 'N'; localStorage.setItem('shift_theme', 'N'); }   // 前の名前から移す
  return THEMES.some(t => t.id === id) ? id : '';
}
function applyTheme(id) {
  const el = document.documentElement, t = THEMES.find(x => x.id === id) || THEMES[0];
  THEME_KEYS.forEach(k => el.style.removeProperty(k));
  Object.entries(t.v || {}).forEach(([k, v]) => el.style.setProperty(k, v));
  el.classList.toggle('themed', !!t.id);
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', (t.v && t.v['--gr']) || '#6A8F6A');
}
applyTheme(appTheme());
