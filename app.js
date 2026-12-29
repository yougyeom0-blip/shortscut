/* ═══════════════════════════════════════════════════════════════════
   쇼츠컷 (Shortscut) — 유튜브 롱폼 → 9:16 쇼츠 자동 컷편집 웹앱
   빌드 스텝 없음 · 모든 API 키는 이 브라우저 localStorage에만 저장
   ═══════════════════════════════════════════════════════════════════ */
'use strict';

/* ───────────────────────── Helpers ───────────────────────── */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function h(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v; // trusted static markup only
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(n.dataset, v);
      else n.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of kids.flat(3)) {
    if (c == null || c === false) continue;
    n.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return n;
}
const escXml = (s) => String(s || '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const charLen = (s) => Array.from(String(s || '')).length;
const truncate = (s, n) => (charLen(s) > n ? Array.from(s).slice(0, n).join('') + '…' : String(s || ''));
const sliceChars = (s, n) => Array.from(String(s || '')).slice(0, Math.max(0, n)).join('').trim();

function lsGet(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}
function lsSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
}

function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, '') + '억';
  if (n >= 1e4) return (n / 1e4).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '') + '만';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + '천';
  return String(Math.round(n));
}
function fmtDur(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
  const p = (x) => String(x).padStart(2, '0');
  return hh > 0 ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}
function fmtAgo(hours) {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}분 전`;
  if (hours < 24) return `${Math.round(hours)}시간 전`;
  if (hours < 24 * 30) return `${Math.round(hours / 24)}일 전`;
  if (hours < 24 * 365) return `${Math.round(hours / (24 * 30))}개월 전`;
  return `${Math.round(hours / (24 * 365))}년 전`;
}
function parseISO8601Dur(dur) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(dur || '');
  if (!m) return 0;
  return (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+(m[3] || 0)) * 60 + Math.round(+(m[4] || 0));
}
function parseTimeInput(str) {
  const raw = String(str == null ? '' : str).trim();
  if (!raw) return NaN;
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.round(parseFloat(raw) * 10) / 10;
  const parts = raw.split(':').map((p) => p.trim());
  if (parts.some((p) => p === '' || !/^\d+(\.\d+)?$/.test(p))) return NaN;
  let sec = 0;
  for (const p of parts) sec = sec * 60 + parseFloat(p);
  return Math.round(sec * 10) / 10;
}
function parseYouTubeId(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  try {
    const u = new URL(s);
    const v = u.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
  } catch { /* ignore */ }
  return null;
}

/* ───────────────────────── Storage keys ───────────────────────── */
const LS_SETTINGS = 'shortscut.settings.v1';
const LS_PROJECTS = 'shortscut.projects.v1';
const LS_ACTIVE = 'shortscut.active.v1';
const PROJECT_TTL_MS = 30 * 24 * 3600 * 1000; // 30일 보관
const DEFAULT_REPO = 'yougyeom0-blip/shortscut';
const MAX_CUTS = 10;

/* ───────────────────────── Style templates (6종) ───────────────────────── */
const STYLES = {
  dark_news: {
    name: '다크 게임뉴스', sub: '신뢰감 · 뉴스형', emoji: '🎮',
    swatch: { bg: 'linear-gradient(170deg,#070b14,#16233d)', title: '#e2e8f0', titleBg: '#1e293b', accent: '#38bdf8', cap: '#ffffff', capBg: '#0b1220' },
    phoneBg: 'linear-gradient(170deg,#070b14 0%,#111a2e 60%,#0b1220 100%)',
    hook: { color: '#ffffff', bg: 'rgba(11,18,32,0.88)', border: '0', radius: '12px', shadow: '0 2px 10px rgba(0,0,0,.6)', font: null, weight: 800, spacing: '-0.01em' },
    caption: { color: '#ffffff', bg: 'rgba(0,0,0,0.72)', border: '0', shadow: '0 1px 3px rgba(0,0,0,.8)', font: null, weight: 700 },
    accent: '#38bdf8', showBar: true,
    captions: ['핵심만 빠르게 정리합니다', '여기서 반전 하나 나옵니다', '끝까지 보면 다 이해됩니다', '이건 꼭 기억해 두세요']
  },
  breaking_yellow: {
    name: '속보 옐로우', sub: '긴급 · 속보형', emoji: '🚨',
    swatch: { bg: 'linear-gradient(170deg,#1a1200,#4a3500)', title: '#facc15', titleBg: '#facc15', accent: '#facc15', cap: '#111827', capBg: '#ffffff' },
    phoneBg: 'linear-gradient(170deg,#1a1200 0%,#3b2a00 60%,#1a1200 100%)',
    hook: { color: '#111827', bg: '#facc15', border: '0', radius: '6px', shadow: '0 4px 14px rgba(0,0,0,.45)', font: null, weight: 900, spacing: '-0.01em' },
    caption: { color: '#111827', bg: 'rgba(255,255,255,0.95)', border: '0', shadow: 'none', font: null, weight: 800 },
    accent: '#facc15', showBar: true,
    captions: ['속보! 방금 뜬 내용입니다', '이게 진짜 중대한 부분', '결론은 이겁니다', '놓치면 나중에 후회함']
  },
  neon_viral: {
    name: '네온 바이럴', sub: '강렬 · 바이럴형', emoji: '⚡',
    swatch: { bg: 'linear-gradient(170deg,#1e1b4b,#0f0728)', title: '#fdf2f8', titleBg: '#4c1d95', accent: '#f472b6', cap: '#ecfeff', capBg: '#111827' },
    phoneBg: 'radial-gradient(circle at 20% 0%, #4c1d95 0%, #0f0728 55%, #090414 100%)',
    hook: { color: '#fdf2f8', bg: 'rgba(76,29,149,0.84)', border: '2px solid #22d3ee', radius: '14px', shadow: '0 0 14px rgba(244,114,182,.75), 0 2px 4px rgba(0,0,0,.7)', font: null, weight: 900, spacing: '-0.01em' },
    caption: { color: '#ecfeff', bg: 'rgba(17,24,39,0.74)', border: '1px solid #f472b6', shadow: '0 0 8px rgba(34,211,238,.6)', font: null, weight: 800 },
    accent: '#f472b6', showBar: true,
    captions: ['이거 모르면 손해임 ㅋㅋ', '미쳤다 이 장면', '끝까지 보면 소름 돋음', '지금 바로 확인 ㄱㄱ']
  },
  minimal_white: {
    name: '미니멀 화이트', sub: '깔끔 · 정보형', emoji: '🤍',
    swatch: { bg: 'linear-gradient(170deg,#f8fafc,#cbd5e1)', title: '#0f172a', titleBg: '#ffffff', accent: '#0f172a', cap: '#0f172a', capBg: '#ffffff' },
    phoneBg: 'linear-gradient(170deg,#f8fafc 0%,#e2e8f0 100%)',
    hook: { color: '#0f172a', bg: 'rgba(255,255,255,0.97)', border: '0', radius: '10px', shadow: '0 6px 18px rgba(15,23,42,.18)', font: null, weight: 800, spacing: '-0.01em' },
    caption: { color: '#0f172a', bg: 'rgba(255,255,255,0.94)', border: '1px solid rgba(15,23,42,.16)', shadow: 'none', font: null, weight: 700 },
    accent: '#0f172a', showBar: false,
    captions: ['한 줄 요약: 핵심은 여기', '놓치면 아쉬운 장면', '정리하면 이렇습니다', '차분하게 짚어드릴게요']
  },
  black_cinema: {
    name: '블랙 시네마', sub: '영화 · 감성형', emoji: '🎬',
    swatch: { bg: 'linear-gradient(170deg,#000000,#16161c)', title: '#f9fafb', titleBg: '#000000', accent: '#e5e7eb', cap: '#f9fafb', capBg: '#000000' },
    phoneBg: 'linear-gradient(170deg,#000000 0%,#0c0c10 60%,#000000 100%)',
    hook: { color: '#f9fafb', bg: 'rgba(0,0,0,0.88)', border: '0', radius: '4px', shadow: 'none', font: 'Georgia, "Times New Roman", serif', weight: 700, spacing: '0.04em' },
    caption: { color: '#f9fafb', bg: 'rgba(0,0,0,0.82)', border: '0', shadow: 'none', font: null, weight: 600 },
    accent: '#e5e7eb', showBar: true,
    captions: ['이 장면, 그냥 지나가면 안 됩니다', '여기가 이 영상의 클라이맥스', '여운 남는 마지막 장면', '소리 켜고 보세요']
  },
  retro_arcade: {
    name: '레트로 아케이드', sub: '게임 · 픽셀형', emoji: '👾',
    swatch: { bg: 'linear-gradient(170deg,#0b1026,#1e1b4b)', title: '#fde047', titleBg: '#1e1b4b', accent: '#22c55e', cap: '#a7f3d0', capBg: '#0f172a' },
    phoneBg: 'repeating-linear-gradient(0deg, rgba(255,255,255,0.035) 0 2px, transparent 2px 5px), linear-gradient(170deg,#0b1026 0%,#1e1b4b 100%)',
    hook: { color: '#fde047', bg: 'rgba(30,27,75,0.94)', border: '3px solid #f43f5e', radius: '6px', shadow: '3px 3px 0 #f43f5e', font: '"Courier New", ui-monospace, monospace', weight: 900, spacing: '0.01em' },
    caption: { color: '#a7f3d0', bg: 'rgba(15,23,42,0.9)', border: '2px solid #22c55e', shadow: 'none', font: '"Courier New", ui-monospace, monospace', weight: 800 },
    accent: '#22c55e', showBar: true,
    captions: ['게임 시작! 오늘의 핵심', '레벨 업 장면 등장', '클리어! 정리 끝', '계속 이어집니다']
  }
};

/* ───────────────────────── Demo data (샘플) ───────────────────────── */
const DEMO_PALETTES = [['#1e3a8a', '#38bdf8'], ['#4c1d95', '#f472b6'], ['#064e3b', '#34d399'], ['#7c2d12', '#fbbf24'], ['#1e1b4b', '#a78bfa'], ['#0f172a', '#f87171'], ['#0c4a6e', '#2dd4bf']];

function wrapChars(text, max) {
  const out = [];
  let cur = '';
  for (const ch of Array.from(String(text || ''))) {
    if (charLen(cur + ch) > max) { out.push(cur); cur = ''; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function demoThumb(item) {
  let hash = 0;
  for (const ch of String(item.id || 'x')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const [c1, c2] = DEMO_PALETTES[hash % DEMO_PALETTES.length];
  const lines = wrapChars(item.title || '', 14).slice(0, 2);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>` +
    `<rect width="640" height="360" fill="url(#g)"/>` +
    `<circle cx="545" cy="60" r="130" fill="rgba(255,255,255,.08)"/><circle cx="70" cy="310" r="95" fill="rgba(0,0,0,.18)"/>` +
    `<circle cx="320" cy="150" r="44" fill="rgba(0,0,0,.42)"/><path d="M306 128l34 22-34 22z" fill="#ffffff"/>` +
    `<rect x="20" y="18" width="86" height="28" rx="8" fill="rgba(0,0,0,.45)"/>` +
    `<text x="63" y="37" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="700" fill="#ffffff">DEMO</text>` +
    `<text x="24" y="300" font-family="sans-serif" font-size="24" font-weight="700" fill="#ffffff">${escXml(lines[0] || '')}</text>` +
    `<text x="24" y="332" font-family="sans-serif" font-size="24" font-weight="700" fill="#ffffff">${escXml(lines[1] || '')}</text>` +
    `</svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/* 샘플 데이터 — 실제 API 응답과 같은 구조(제목·채널·조회수·구독자·길이·게시시각·라이선스) */
const DEMO_TREND_RAW = [
  { id: 'demo_t01', title: '브롤스타즈 신규 브롤러 첫 공개! 이번 업데이트 핵심 정리', channelTitle: '게임 뉴스 데모', views: 1840000, likes: 52000, seconds: 48, hoursAgo: 9, subscribers: 120000, description: '브롤스타즈 신규 브롤러와 밸런스 패치를 정리한 게임 뉴스 샘플입니다.' },
  { id: 'demo_t02', title: '클래시 오브 클랜 대형 패치 총정리', channelTitle: '픽셀 아카이브', views: 940000, likes: 31000, seconds: 612, hoursAgo: 30, subscribers: 85000, description: '클래시 오브 클랜 패치 내용을 정리한 게임 샘플입니다.' },
  { id: 'demo_t03', title: '메이플 신규 직업 진짜 사기인 이유', channelTitle: '메이플 데모', views: 2310000, likes: 88000, seconds: 765, hoursAgo: 15, subscribers: 410000, description: '메이플스토리 신규 직업 분석 게임 샘플입니다.' },
  { id: 'demo_t04', title: 'GTA 6 새 예고편 숨은 장면 7가지', channelTitle: '게임 이론 데모', views: 5620000, likes: 210000, seconds: 534, hoursAgo: 52, subscribers: 1200000, description: 'GTA 6 예고편 분석 게임 이론 샘플입니다.' },
  { id: 'demo_t05', title: '마인크래프트 1시간 만에 다이아 찾는 법', channelTitle: '블록 연구소', views: 760000, likes: 24000, seconds: 1865, hoursAgo: 70, subscribers: 44000, description: '마인크래프트 공략 게임 샘플입니다.' },
  { id: 'demo_t06', title: '이 게임 왜 갑자기 난리 났는지 3분 요약', channelTitle: '게임 레이더 데모', views: 420000, likes: 19000, seconds: 212, hoursAgo: 5, subscribers: 12000, description: '화제의 게임을 3분 만에 요약해 주는 샘플입니다.' },
  { id: 'demo_t07', title: '롤 신챔프 스킬셋 공개 반응 모음', channelTitle: '미드 라인 데모', views: 1120000, likes: 37000, seconds: 498, hoursAgo: 22, subscribers: 260000, description: '리그 오브 레전드 신규 챔피언 반응 모음 게임 샘플입니다.' },
  { id: 'demo_t08', title: '발로란트 신맵 첫 플레이 하이라이트', channelTitle: '에임 데모', views: 680000, likes: 29000, seconds: 58, hoursAgo: 11, subscribers: 31000, description: '발로란트 신맵 플레이 하이라이트 게임 샘플입니다.' },
  { id: 'demo_t09', title: '포켓몬 신작 정보 총정리 (스포 주의)', channelTitle: '트레이너 일기', views: 3050000, likes: 120000, seconds: 845, hoursAgo: 120, subscribers: 520000, description: '포켓몬 신작 정보를 모은 게임 샘플입니다.' },
  { id: 'demo_t10', title: '로블록스 인기 게임 순위 TOP 5', channelTitle: '키즈 게임 데모', views: 890000, likes: 33000, seconds: 420, hoursAgo: 40, subscribers: 150000, description: '로블록스 인기 게임 순위 샘플입니다.' },
  { id: 'demo_t11', title: '디비전 신규 시즌 뭐가 달라졌나', channelTitle: '택티컬 데모', views: 310000, likes: 8000, seconds: 730, hoursAgo: 18, subscribers: 60000, description: '디비전 신규 시즌 변경점 게임 샘플입니다.' },
  { id: 'demo_t12', title: '배틀그라운드 2027 로드맵 공개!', channelTitle: '배그 데모', views: 1450000, likes: 45000, seconds: 390, hoursAgo: 60, subscribers: 340000, description: '배틀그라운드 로드맵 공개 게임 뉴스 샘플입니다.' }
];

const DEMO_CC_RAW = [
  { id: 'demo_c01', title: '게임 기획자가 말하는 재미의 본질 (강연 전체)', channelTitle: '게임 아카데미 데모', views: 320000, likes: 14000, seconds: 1260, hoursAgo: 100, subscribers: 42000, license: 'creativeCommon', description: '게임 기획 강연 전체 영상 샘플입니다.' },
  { id: 'demo_c02', title: '클래시 오브 클랜 12홀 공략 완전 정복 가이드', channelTitle: '전략 노트 데모', views: 210000, likes: 9800, seconds: 1640, hoursAgo: 300, subscribers: 20000, license: 'creativeCommon', description: '클래시 오브 클랜 공략 게임 가이드 샘플입니다.' },
  { id: 'demo_c03', title: '브롤스타즈 챔피언십 2026 결승 하이라이트', channelTitle: '이스포츠 아카이브', views: 540000, likes: 22000, seconds: 3400, hoursAgo: 220, subscribers: 96000, license: 'creativeCommon', description: '브롤스타즈 이스포츠 결승 게임 하이라이트 샘플입니다.' },
  { id: 'demo_c04', title: '메이플스토리 사운드트랙 라이브 콘서트', channelTitle: 'OST 라이브 데모', views: 780000, likes: 41000, seconds: 2700, hoursAgo: 500, subscribers: 130000, license: 'creativeCommon', description: '메이플스토리 OST 콘서트 게임 음악 샘플입니다.' },
  { id: 'demo_c05', title: '마인크래프트로 배우는 건축 디자인 기초', channelTitle: '블록 스쿨', views: 160000, likes: 7400, seconds: 1080, hoursAgo: 720, subscribers: 38000, license: 'creativeCommon', description: '마인크래프트 건축 강의 게임 샘플입니다.' },
  { id: 'demo_c06', title: 'GTA 6 공식 트레일러 장면별 분석', channelTitle: '프레임 분석 데모', views: 430000, likes: 18000, seconds: 920, hoursAgo: 90, subscribers: 28000, license: 'creativeCommon', description: 'GTA 6 트레일러 분석 게임 샘플입니다.' },
  { id: 'demo_c07', title: '게임 뉴스 이번 주 핵심 10가지 (주간 정리)', channelTitle: '게임 뉴스 데모', views: 98000, likes: 3200, seconds: 1500, hoursAgo: 60, subscribers: 11000, license: 'creativeCommon', description: '이번 주 게임 뉴스 핵심 정리 샘플입니다.' },
  { id: 'demo_c08', title: '인디 게임 개발기: 혼자서 3년 만든 게임', channelTitle: '인디 로그', views: 260000, likes: 15000, seconds: 1960, hoursAgo: 1500, subscribers: 17000, license: 'creativeCommon', description: '인디 게임 개발 이야기 샘플입니다.' },
  { id: 'demo_c09', title: '롤드컵 2026 결승 풀 경기 다시보기', channelTitle: '이스포츠 아카이브', views: 1100000, likes: 38000, seconds: 9200, hoursAgo: 400, subscribers: 96000, license: 'creativeCommon', description: '롤드컵 결승 게임 풀 경기 샘플입니다.' },
  { id: 'demo_c10', title: '클래시 로얄 메타 분석: 이번 시즌 승률 TOP 10', channelTitle: '전략 노트 데모', views: 120000, likes: 5000, seconds: 1680, hoursAgo: 240, subscribers: 20000, license: 'creativeCommon', description: '클래시 로얄 메타 게임 분석 샘플입니다.' },
  { id: 'demo_c11', title: '포켓몬 월드 챔피언십 2026 결승전', channelTitle: '트레이너 일기', views: 610000, likes: 25000, seconds: 5600, hoursAgo: 800, subscribers: 520000, license: 'creativeCommon', description: '포켓몬 월드 챔피언십 게임 결승 샘플입니다.' },
  { id: 'demo_c12', title: '로블록스 인기 게임 10선 리뷰', channelTitle: '키즈 게임 데모', views: 88000, likes: 3100, seconds: 840, hoursAgo: 140, subscribers: 150000, license: 'creativeCommon', description: '로블록스 인기 게임 리뷰 샘플입니다.' },
  { id: 'demo_c13', title: '클래시 오브 클랜 장벽 배치 기초 강의', channelTitle: '전략 노트 데모', views: 145000, likes: 6100, seconds: 1100, hoursAgo: 130, subscribers: 20000, license: 'creativeCommon', description: '클래시 오브 클랜 장벽 배치 게임 강의 샘플입니다.' },
  { id: 'demo_c14', title: '브롤스타즈 신규 맵별 추천 브롤러 정리', channelTitle: '게임 뉴스 데모', views: 176000, likes: 7200, seconds: 760, hoursAgo: 260, subscribers: 120000, license: 'creativeCommon', description: '브롤스타즈 맵별 추천 브롤러 게임 정리 샘플입니다.' },
  { id: 'demo_c15', title: '메이플스토리 초보자 육성 로드맵 (2026)', channelTitle: '메이플 데모', views: 232000, likes: 9800, seconds: 1150, hoursAgo: 480, subscribers: 410000, license: 'creativeCommon', description: '메이플스토리 육성 로드맵 게임 가이드 샘플입니다.' }
];

const DEMO_CATALOG = {};
for (const raw of [...DEMO_TREND_RAW, ...DEMO_CC_RAW]) DEMO_CATALOG[raw.id] = raw;

function materializeDemo(raw) {
  const item = {
    ...raw,
    demo: true,
    license: raw.license || 'youtube',
    channelId: 'demo_ch_' + raw.id,
    publishedAt: new Date(Date.now() - raw.hoursAgo * 3600 * 1000).toISOString()
  };
  return finalizeItem(item);
}

function finalizeItem(item) {
  const now = Date.now();
  const pub = new Date(item.publishedAt).getTime();
  item.hoursOld = Math.max(0.1, (now - pub) / 3600000);
  item.viewsPerHour = (Number(item.views) || 0) / item.hoursOld;
  item.viralPct = item.subscribers > 0 ? ((Number(item.views) || 0) / item.subscribers) * 100 : null;
  if (item.demo) item.thumb = demoThumb(item);
  else item.thumb = `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`;
  return item;
}

/* ───────────────────────── State ───────────────────────── */
const state = {
  settings: { ytKey: '', geminiKey: '', ghToken: '', ghRepo: DEFAULT_REPO },
  trend: { mode: 'chart', region: 'KR', period: '168', category: '20', keyword: '', sort: 'vph', items: [], loading: false, error: '', live: false, fallback: false, loaded: false },
  cc: { keyword: '게임', duration: 'medium', period: '720', sort: 'views', ccOnly: true, items: [], loading: false, error: '', live: false, fallback: false, loaded: false },
  tab: 'trend',
  draft: null,
  projects: [],
  activeProjectId: null
};
let saveTimer = null;

/* ───────────────────────── Draft helpers ───────────────────────── */
function newDraft() {
  return {
    id: 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    url: '', videoId: '', demo: false,
    sourceTitle: '', sourceChannel: '', sourceDescription: '', sourceDuration: 600, sourceViews: 0, sourceLicense: '',
    title: '', suggestions: [], cropMode: 'blur', style: 'dark_news',
    cuts: [{ start: 0, end: 30, title: '', caption: '' }],
    description: '', hashtags: '', pinnedComment: '', transcript: '',
    activeCut: 0, createdAt: Date.now(), updatedAt: Date.now()
  };
}
function ensureDraftShape(d) {
  const base = newDraft();
  for (const k of Object.keys(base)) if (!(k in d)) d[k] = base[k];
  if (!Array.isArray(d.cuts) || !d.cuts.length) d.cuts = base.cuts;
  d.cuts = d.cuts.slice(0, MAX_CUTS).map((c) => ({
    start: Number.isFinite(+c.start) ? +c.start : 0,
    end: Number.isFinite(+c.end) ? +c.end : 30,
    title: c.title || '', caption: c.caption || ''
  }));
  if (!STYLES[d.style]) d.style = 'dark_news';
  if (d.cropMode !== 'crop') d.cropMode = 'blur';
  d.activeCut = clamp(Number(d.activeCut) || 0, 0, d.cuts.length - 1);
  d.sourceDuration = Math.max(1, Number(d.sourceDuration) || 600);
  d.suggestions = Array.isArray(d.suggestions) ? d.suggestions : [];
  return d;
}
function draftThumb(d) {
  if (!d || !d.videoId) return '';
  if (d.demo) return DEMO_CATALOG[d.videoId] ? demoThumb(DEMO_CATALOG[d.videoId]) : '';
  return `https://i.ytimg.com/vi/${d.videoId}/hqdefault.jpg`;
}
function draftThumbHi(d) {
  if (!d || !d.videoId) return '';
  if (d.demo) return draftThumb(d);
  return `https://i.ytimg.com/vi/${d.videoId}/maxresdefault.jpg`;
}

/* ───────────────────────── YouTube API ───────────────────────── */
function ytErrorMsg(err) {
  const msg = (err && err.message) ? err.message : String(err || '알 수 없는 오류');
  if (/NO_KEY/i.test(msg)) return 'YouTube API 키가 없어요.';
  if (/quotaExceeded|quota/i.test(msg)) return '오늘의 YouTube API 할당량(10,000 유닛)을 다 썼어요. 내일 다시 시도하거나 다른 키를 넣어 주세요.';
  if (/API key not valid|keyInvalid|API_KEY_INVALID/i.test(msg)) return 'API 키가 올바르지 않아요. 설정(⚙️)에서 다시 확인해 주세요.';
  if (/accessNotConfigured|has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) return 'YouTube Data API v3가 아직 사용 설정되지 않았어요. Google Cloud Console → 라이브러리에서 「YouTube Data API v3」를 켜 주세요.';
  if (/referer|referrer/i.test(msg)) return 'API 키의 웹사이트 제한(referrer)에 이 페이지 주소가 허용되지 않았어요. 키 제한을 「없음」 또는 https://shortscut.pages.dev/* 로 두세요.';
  if (/NOT_FOUND/i.test(msg)) return '영상을 찾을 수 없어요 (비공개·삭제·지역 제한).';
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return '네트워크 오류로 YouTube API에 연결하지 못했어요.';
  return msg;
}

async function ytGet(endpoint, params) {
  const key = state.settings.ytKey;
  if (!key) throw new Error('NO_KEY');
  const qs = new URLSearchParams({ ...params, key });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}?${qs.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data.error && data.error.message) || `YouTube API 오류 (${res.status})`);
  return data;
}

function mapVideo(v) {
  return {
    id: v.id, demo: false, license: (v.snippet && v.snippet.license) || 'youtube',
    title: (v.snippet && v.snippet.title) || '',
    channelTitle: (v.snippet && v.snippet.channelTitle) || '',
    channelId: (v.snippet && v.snippet.channelId) || '',
    publishedAt: (v.snippet && v.snippet.publishedAt) || new Date().toISOString(),
    description: (v.snippet && v.snippet.description) || '',
    views: Number(v.statistics && v.statistics.viewCount) || 0,
    likes: Number(v.statistics && v.statistics.likeCount) || 0,
    seconds: parseISO8601Dur(v.contentDetails && v.contentDetails.duration),
    subscribers: null
  };
}

async function attachChannels(items) {
  const ids = [...new Set(items.map((i) => i.channelId).filter(Boolean))].slice(0, 50);
  if (!ids.length) return items;
  try {
    const c = await ytGet('channels', { part: 'statistics', id: ids.join(',') });
    const map = {};
    for (const ch of c.items || []) {
      const s = ch.statistics || {};
      map[ch.id] = s.subscriberCount != null ? Number(s.subscriberCount) : null;
    }
    for (const it of items) it.subscribers = map[it.channelId] != null ? map[it.channelId] : null;
  } catch { /* 구독자 수는 선택 정보 — 실패해도 계속 */ }
  return items;
}

async function searchVideos({ q, region, periodH, duration, licenseOnly, order, max = 30 }) {
  const params = {
    part: 'snippet', type: 'video', q, maxResults: String(max),
    order: order || 'viewCount', regionCode: region || 'KR', safeSearch: 'none'
  };
  if (periodH) params.publishedAfter = new Date(Date.now() - periodH * 3600 * 1000).toISOString();
  if (duration && duration !== 'any') params.videoDuration = duration;
  if (licenseOnly) params.videoLicense = 'creativeCommon';
  const s = await ytGet('search', params);
  const ids = (s.items || []).map((i) => i.id && i.id.videoId).filter(Boolean);
  if (!ids.length) return [];
  const v = await ytGet('videos', { part: 'snippet,contentDetails,statistics', id: ids.join(',') });
  return (v.items || []).map(mapVideo);
}

const SORTERS = {
  views: (i) => i.views,
  likes: (i) => i.likes,
  vph: (i) => i.viewsPerHour,
  viral: (i) => (i.viralPct != null ? i.viralPct : -1)
};
function sortItems(items, sort) {
  const key = SORTERS[sort] || SORTERS.views;
  return [...items].sort((a, b) => key(b) - key(a));
}

/* ───────────────────────── Rendering: cards ───────────────────────── */
function skeletonCards(grid, n = 6) {
  grid.textContent = '';
  for (let i = 0; i < n; i++) {
    grid.append(h('div', { class: 'card skeleton' },
      h('div', { class: 'sk-thumb' }),
      h('div', { class: 'sk-line', style: { marginTop: '12px' } }),
      h('div', { class: 'sk-line w60' }),
      h('div', { class: 'sk-line', style: { height: '30px', marginTop: '14px' } })
    ));
  }
}

function buildCard(item, rank) {
  const titleLen = charLen(item.title);
  const lenOk = titleLen <= 20;
  const isTop = rank <= 3;

  const thumbWrap = h('div', { class: 'thumb-wrap' },
    h('img', { src: item.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }),
    h('span', { class: `tbadge rank ${isTop ? '' : 'plain'}` }, isTop ? `🔥 급상승 TOP ${rank}` : `#${rank}`),
    item.license === 'creativeCommon' ? h('span', { class: 'tbadge cc' }, '🟢 CC 재사용 허용') : null,
    h('span', { class: 'duration' }, fmtDur(item.seconds))
  );

  const pills = h('div', { class: 'pill-row' },
    h('span', { class: 'pill', title: '조회수 ÷ 게시 후 경과 시간' }, `⚡ 시간당 ${fmtNum(Math.round(item.viewsPerHour))}`),
    item.viralPct != null ? h('span', { class: 'pill pink', title: '조회수 ÷ 구독자 수 × 100' }, `🚀 바이럴 ${fmtNum(Math.round(item.viralPct))}%`) : null,
    h('span', { class: `pill ${lenOk ? 'green' : 'warn'}`, title: '쇼츠 제목은 20자 이내가 핵심이에요' },
      lenOk ? `제목 ${titleLen}자 ✓ 20자 훅` : `제목 ${titleLen}자 · 20자 권장 ↑${titleLen - 20}`)
  );

  return h('article', { class: 'card' },
    thumbWrap,
    h('div', { class: 'card-body' },
      h('h3', { class: 'card-title', title: item.title }, item.title),
      h('p', { class: 'card-channel' }, `📺 ${item.channelTitle}${item.subscribers ? ' · 구독자 ' + fmtNum(item.subscribers) : ''}`),
      h('div', { class: 'card-meta' },
        h('span', null, `👁 조회 ${fmtNum(item.views)}`),
        h('span', null, '·'),
        h('span', null, `👍 ${fmtNum(item.likes)}`),
        h('span', null, '·'),
        h('span', null, fmtAgo(item.hoursOld))
      ),
      pills,
      h('button', { class: 'btn primary make', type: 'button', onclick: () => sendToMake(item) }, '쇼츠로 만들기 →')
    )
  );
}

function renderCards(grid, items, opts = {}) {
  grid.textContent = '';
  if (!items.length) {
    grid.append(h('div', { class: 'empty' },
      h('strong', null, opts.emptyTitle || '조건에 맞는 영상이 없어요'),
      h('span', null, opts.emptyHint || '기간을 늘리거나 다른 키워드로 검색해 보세요.')
    ));
    return;
  }
  items.forEach((item, i) => grid.append(buildCard(item, i + 1)));
}

/* ───────────────────────── Rendering: trend tab ───────────────────────── */
function setStatusLine(el, parts) {
  el.textContent = '';
  for (const p of parts) {
    if (p == null) continue;
    el.append(p.nodeType ? p : document.createTextNode(String(p)));
  }
}

function updateSettingsUI() {
  const hasYt = !!state.settings.ytKey;
  const chip = $('#keyStatus');
  chip.classList.toggle('live', hasYt);
  $('#keyStatusText').textContent = hasYt ? 'YouTube API 연결됨' : '데모 모드';

  const bannerInfo = (bannerEl, textEl, btnEl, live) => {
    bannerEl.classList.toggle('live', live);
    textEl.textContent = live
      ? '실제 YouTube Data API v3 데이터로 불러와요 · 지역·기간·정렬을 바꿔 보세요 · 키는 이 브라우저에만 저장돼요.'
      : '지금은 샘플(데모) 모드예요 — 실제 인기 영상은 무료 YouTube Data API v3 키를 넣으면 바로 보여요. (키는 이 브라우저에만 저장)';
    btnEl.textContent = live ? '⚙️ 키 변경' : '🔑 API 키 설정';
    btnEl.onclick = openSettings;
  };
  bannerInfo($('#trendBanner'), $('#trendBannerText'), $('#trendBannerBtn'), hasYt);
  bannerInfo($('#ccBanner'), $('#ccBannerText'), $('#ccBannerBtn'), hasYt);

  const repo = state.settings.ghRepo || DEFAULT_REPO;
  const hint = $('#ghaHint');
  hint.textContent = '';
  hint.append(document.createTextNode('GitHub Actions 실행: 저장소 '));
  hint.append(h('a', { href: `https://github.com/${repo}/actions/workflows/cut-shorts.yml`, target: '_blank', rel: 'noopener' }, `${repo} · cut-shorts.yml`));
  hint.append(document.createTextNode(state.settings.ghToken ? ' · PAT 저장됨(이 브라우저에만)' : ' · PAT 미설정 → JSON 복사 후 GitHub 웹에서 수동 실행 가능'));
}

async function fetchTrend() {
  const t = state.trend;
  t.loading = true; t.error = ''; t.fallback = false;
  renderTrendStatus();
  skeletonCards($('#trendGrid'), 6);
  const periodH = Number(t.period) || 168;
  const kw = t.keyword.trim();
  try {
    if (!state.settings.ytKey) {
      await delay(90);
      let items = DEMO_TREND_RAW.map(materializeDemo).filter((i) => i.hoursOld <= periodH);
      if (t.mode === 'search') {
        if (kw) items = items.filter((i) => (i.title + ' ' + i.channelTitle + ' ' + i.description).toLowerCase().includes(kw.toLowerCase()));
      }
      t.items = sortItems(items, t.sort);
      t.live = false; t.loaded = true;
    } else {
      let items;
      if (t.mode === 'chart') {
        const params = { part: 'snippet,contentDetails,statistics', chart: 'mostPopular', regionCode: t.region, maxResults: '50' };
        if (t.category) params.videoCategoryId = t.category;
        const v = await ytGet('videos', params);
        items = (v.items || []).map(mapVideo).filter((i) => finalizeItem(i).hoursOld <= periodH);
      } else {
        if (!kw) {
          t.loading = false; t.loaded = true; t.items = [];
          renderTrend();
          toast('키워드를 입력하거나 퀵 검색 버튼을 눌러 주세요', 'bad');
          return;
        }
        items = await searchVideos({ q: kw, region: t.region, periodH, order: 'viewCount', max: 30 });
      }
      await attachChannels(items);
      items.forEach(finalizeItem);
      t.items = sortItems(items, t.sort);
      t.live = true; t.loaded = true;
    }
  } catch (e) {
    t.error = ytErrorMsg(e);
    t.live = !!state.settings.ytKey;
    t.fallback = true;
    t.items = sortItems(DEMO_TREND_RAW.map(materializeDemo).filter((i) => i.hoursOld <= periodH), t.sort);
    t.loaded = true;
  }
  t.loading = false;
  renderTrend();
}

function renderTrendStatus() {
  const t = state.trend;
  const st = $('#trendStatus');
  if (t.loading) {
    setStatusLine(st, [h('span', { class: 'spinner' }), ' 불러오는 중...']);
    return;
  }
  const parts = [];
  if (t.error) {
    parts.push(h('span', { style: { color: '#fca5a5' } }, `⚠️ ${t.error}`));
    if (t.fallback) parts.push(' · 대신 샘플(데모) 데이터를 보여드려요');
  } else {
    parts.push(t.live ? '🟢 실제 YouTube 데이터' : '🟡 샘플(데모) 데이터(실제 제목·수치가 아닙니다)');
    parts.push(` · ${t.items.length}개 · ${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 기준`);
    if (t.mode === 'chart') parts.push(` · ${t.category ? '카테고리 필터' : '전체 카테고리'}`);
    if (t.sort === 'viral' && t.items.length && t.items.every((i) => i.viralPct == null)) parts.push(' · 구독자 수 비공개 채널이라 바이럴 지수를 계산할 수 없어요');
  }
  setStatusLine(st, parts);
}

function renderTrend() {
  renderTrendStatus();
  const t = state.trend;
  const grid = $('#trendGrid');
  if (t.loading) return;
  if (!t.items.length) {
    renderCards(grid, [], {
      emptyTitle: t.mode === 'search' ? '검색 결과가 없어요' : '이 기간에 인기 영상이 없어요',
      emptyHint: t.mode === 'search' ? '다른 키워드로 검색하거나 퀵 검색 버튼을 눌러 보세요.' : '기간을 7일·30일로 늘려 보세요.'
    });
    return;
  }
  renderCards(grid, t.items);
}

/* ───────────────────────── Rendering: CC tab ───────────────────────── */
async function fetchCC() {
  const c = state.cc;
  c.loading = true; c.error = ''; c.fallback = false;
  renderCCStatus();
  skeletonCards($('#ccGrid'), 6);
  const periodH = c.period === '' ? null : Number(c.period);
  const kw = c.keyword.trim();
  try {
    if (!state.settings.ytKey) {
      await delay(90);
      let items = DEMO_CC_RAW.map(materializeDemo);
      if (periodH) items = items.filter((i) => i.hoursOld <= periodH);
      if (c.duration !== 'any') items = items.filter((i) => (c.duration === 'medium' ? (i.seconds >= 240 && i.seconds <= 1200) : i.seconds > 1200));
      if (c.ccOnly) items = items.filter((i) => i.license === 'creativeCommon');
      if (kw) items = items.filter((i) => (i.title + ' ' + i.channelTitle + ' ' + i.description).toLowerCase().includes(kw.toLowerCase()));
      c.items = sortItems(items, c.sort);
      c.live = false; c.loaded = true;
    } else {
      const q = kw || '게임';
      const items = await searchVideos({ q, region: 'KR', periodH, order: 'viewCount', duration: c.duration, licenseOnly: c.ccOnly, max: 30 });
      if (periodH) {
        for (const it of items) finalizeItem(it);
        items.splice(0, items.length, ...items.filter((i) => i.hoursOld <= periodH));
      }
      await attachChannels(items);
      items.forEach(finalizeItem);
      c.items = sortItems(items, c.sort);
      c.live = true; c.loaded = true;
    }
  } catch (e) {
    c.error = ytErrorMsg(e);
    c.live = !!state.settings.ytKey;
    c.fallback = true;
    let items = DEMO_CC_RAW.map(materializeDemo);
    if (c.duration !== 'any') items = items.filter((i) => (c.duration === 'medium' ? (i.seconds >= 240 && i.seconds <= 1200) : i.seconds > 1200));
    c.items = sortItems(items, c.sort);
    c.loaded = true;
  }
  c.loading = false;
  renderCC();
}

function renderCCStatus() {
  const c = state.cc;
  const st = $('#ccStatus');
  if (c.loading) {
    setStatusLine(st, [h('span', { class: 'spinner' }), ' 불러오는 중...']);
    return;
  }
  const parts = [];
  if (c.error) {
    parts.push(h('span', { style: { color: '#fca5a5' } }, `⚠️ ${c.error}`));
    if (c.fallback) parts.push(' · 대신 샘플(데모) 데이터를 보여드려요');
  } else {
    parts.push(c.live ? '🟢 실제 YouTube 데이터(재사용 허용 CC)' : '🟡 샘플(데모) 데이터(실제 제목·수치가 아닙니다)');
    parts.push(` · ${c.items.length}개 · ${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 기준`);
    parts.push(` · 길이: ${c.duration === 'medium' ? '4~20분' : c.duration === 'long' ? '20분+' : '전체'}`);
  }
  setStatusLine(st, parts);
}

function renderCC() {
  renderCCStatus();
  const c = state.cc;
  const grid = $('#ccGrid');
  if (c.loading) return;
  if (!c.items.length) {
    renderCards(grid, [], {
      emptyTitle: '조건에 맞는 CC 영상이 없어요',
      emptyHint: '키워드를 바꾸거나 기간을 「전체」로, 길이를 「전체」로 바꿔 보세요.'
    });
    return;
  }
  renderCards(grid, c.items);
}

/* ───────────────────────── Tab switching ───────────────────────── */
function switchTab(name) {
  state.tab = name;
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === 'panel-' + name));
  if (name === 'cc' && !state.cc.loaded) fetchCC();
  if (name === 'make') renderPreview();
  syncUrl();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

/* ───────────────────────── Tab 3: source / draft ───────────────────────── */
function renderSourceCard() {
  const d = state.draft;
  const card = $('#srcCard');
  card.textContent = '';
  if (!d.videoId) {
    card.className = 'source-card placeholder';
    card.textContent = '아직 불러온 영상이 없어요. 1·2번 탭에서 「쇼츠로 만들기 →」를 누르거나 위에 링크를 붙여넣어 주세요.';
    return;
  }
  card.className = 'source-card';
  const thumb = draftThumb(d);
  const img = h('img', { src: thumb, alt: '' });
  img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true });
  const metaBits = [];
  if (d.sourceChannel) metaBits.push('📺 ' + d.sourceChannel);
  metaBits.push('⏱ ' + fmtDur(d.sourceDuration));
  if (d.sourceViews) metaBits.push('👁 ' + fmtNum(d.sourceViews));
  if (d.sourceLicense === 'creativeCommon') metaBits.push('🟢 CC 재사용 허용');
  if (d.demo) metaBits.push('🧪 샘플 영상(데모)');
  card.append(
    img,
    h('div', { class: 'sc-info' },
      h('p', { class: 'sc-title' }, d.sourceTitle || (d.demo ? '샘플 영상' : '제목을 불러오는 중...')),
      h('p', { class: 'sc-meta' }, metaBits.join(' · ')),
      h('p', { class: 'sc-id' }, d.demo ? d.videoId : `youtube.com/watch?v=${d.videoId}`)
    )
  );
}

function extractCore(title) {
  let t = norm(title);
  if (!t) return '';
  t = t.replace(/^[\[【(（<《][^\]】)）>》]{1,18}[\]】)）>》]\s*/, '');
  t = t.replace(/[\[\]【】()（）<>《》"'“”‘’!?~|·•:;,\-–—]+/g, ' ');
  t = t.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ');
  t = norm(t);
  const cut = t.split(/\s+/).slice(0, 4).join(' ');
  return cut;
}

function fitCore(core, budget) {
  const text = String(core || '').trim();
  if (charLen(text) <= budget) return text;
  const words = text.split(/\s+/);
  let out = '';
  for (const w of words) {
    const cand = out ? out + ' ' + w : w;
    if (charLen(cand) > budget) break;
    out = cand;
  }
  if (!out) out = sliceChars(text, budget);
  return out.trim();
}
function dedupeWords(s) {
  return String(s || '').replace(/(\S+)(\s+\1)+(?=\s|$)/g, '$1');
}

function makeHooks(srcTitle, core) {
  const full = norm(srcTitle);
  const out = [];
  if (full && charLen(full) <= 20) out.push(full);
  const add = (pre, suf) => {
    const budget = 20 - charLen(pre) - charLen(suf);
    if (budget < 2) return;
    const c = fitCore(core || full, budget);
    if (!c) return;
    out.push(dedupeWords(pre + c + suf));
  };
  add('', ' 진짜 이유');
  add('아직도 ', ' 모름?');
  add('', ' 3줄 요약');
  add('이거 ', ' 실화임?');
  add('', ' 핵심만 정리');
  const seen = new Set();
  return out.filter((x) => { if (seen.has(x)) return false; seen.add(x); return true; }).slice(0, 3);
}

function localCutsFor(durationSec) {
  const D = Math.max(10, Math.round(Number(durationSec) || 600));
  if (D <= 80) return [{ start: 0, end: Math.min(D, 40) }];
  const len = Math.min(36, Math.max(18, Math.round(D * 0.07)));
  const fractions = [0.05, 0.36, 0.66];
  const out = [];
  for (const f of fractions) {
    const s = Math.round(D * f);
    const e = Math.min(D, s + len);
    if (e - s >= 8) out.push({ start: s, end: e });
  }
  return out.length ? out : [{ start: 0, end: Math.min(D, 30) }];
}

function buildHashtags(core) {
  const first = (core || '게임').split(/\s+/)[0].replace(/[^\w가-힣ㄱ-ㅎㅏ-ㅣ]/g, '');
  const tags = ['#게임', '#쇼츠', '#하이라이트'];
  if (first && first !== '게임') tags.splice(1, 0, '#' + first);
  return tags.join(' ');
}

function generateLocalDraft(opts = {}) {
  const d = state.draft;
  const style = STYLES[d.style] || STYLES.dark_news;
  const srcTitle = d.sourceTitle || '이 영상';
  const core = extractCore(srcTitle) || '이 영상';
  const hooks = makeHooks(srcTitle, core);
  d.title = hooks[0] || truncate(core, 20);
  d.suggestions = hooks;
  const cuts = localCutsFor(d.sourceDuration);
  d.cuts = cuts.map((c, i) => ({
    start: c.start, end: c.end, title: '',
    caption: truncate(style.captions[i % style.captions.length], 24)
  }));
  d.activeCut = 0;
  d.hashtags = buildHashtags(core);
  const lines = [d.title, '', '이 영상의 핵심 장면만 골라 짧게 담았어요.'];
  if (d.url) lines.push('원본 영상: ' + d.url);
  if (d.sourceLicense === 'creativeCommon') lines.push('(CC 재사용 허용 영상 — 원작자 채널과 원본 링크를 꼭 표기)');
  lines.push('', d.hashtags);
  d.description = lines.join('\n').trim();
  d.pinnedComment = '여기서 제일 궁금한 거 댓글로 남겨주세요 👇';
  d.suggestions = hooks;
  if (!opts.silent) toast('✨ 스마트 초안을 만들었어요 (제목 3종·컷 구간·자막·설명·해시태그·고정댓글)', 'good');
}

async function callGeminiExtract() {
  const d = state.draft;
  const key = state.settings.geminiKey;
  const duration = clamp(Math.round(d.sourceDuration || 600), 20, 36000);
  const model = 'gemini-2.5-flash';
  const context = (d.transcript || d.sourceDescription || '').slice(0, 6000);
  const prompt =
    `너는 유튜브 쇼츠 편집자다. 아래 롱폼 영상 정보를 보고 9:16 쇼츠로 만들 하이라이트 구간을 골라라.\n` +
    `영상 제목: ${d.sourceTitle || '(모름)'}\n` +
    `채널: ${d.sourceChannel || '(모름)'}\n` +
    `영상 길이: ${duration}초\n` +
    `영상 설명/대본: ${context || '(없음 — 제목과 길이만 보고 그럴듯한 구간을 추정해라)'}\n\n` +
    `조건:\n` +
    `- cuts는 2~4개. start/end는 "0:12" 형식의 초 단위 구간. 0초 이상 ${duration}초 이하. 각 구간은 15~45초.\n` +
    `- 대본/설명이 없으면 timestamps는 추정이라는 점을 전제로 길이 안에서 자연스럽게 나눠라.\n` +
    `- titles: 20자 이내 한국어 후킹 제목 3개. AI 티 안 나게 자연스러운 구어체로.\n` +
    `- 각 cut: caption은 18자 내외 한국어 자막 한 줄, title은 그 컷의 상단 훅 제목(15자 이내, 비워도 됨).\n` +
    `- description: 업로드 설명 2~3줄. hashtags: "#태그" 4~6개를 공백으로 구분한 한 문자열. pinnedComment: 고정댓글 1줄.\n` +
    `반드시 아래 JSON 형식만 출력:\n` +
    `{"titles":["","",""],"cuts":[{"start":"0:12","end":"0:40","title":"","caption":""}],"description":"","hashtags":"","pinnedComment":""}`;

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.85, responseMimeType: 'application/json' }
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const em = (data.error && data.error.message) || `Gemini API 오류 (${res.status})`;
    if (res.status === 400 && /API key/i.test(em)) throw new Error('Gemini API 키가 올바르지 않아요. 설정(⚙️)에서 확인해 주세요.');
    if (res.status === 429) throw new Error('Gemini 무료 티어 요청 한도를 잠시 넘었어요. 잠시 후 다시 시도해 주세요.');
    throw new Error(em);
  }
  const text = (((data.candidates || [])[0] || {}).content || {}).parts?.map((p) => p.text || '').join('') || '';
  const start = text.indexOf('{'); const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Gemini 응답에서 JSON을 찾지 못했어요.');
  const parsed = JSON.parse(text.slice(start, end + 1));
  return parsed;
}

async function geminiExtract() {
  if (!state.settings.geminiKey) {
    openSettings();
    toast('Gemini API 키를 먼저 넣어 주세요 (무료 티어 가능)', 'bad');
    return;
  }
  const d = state.draft;
  const btn = $('#geminiDraftBtn');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '🤖 Gemini가 구간을 찾는 중...';
  try {
    const out = await callGeminiExtract();
    const duration = d.sourceDuration || 600;
    let cuts = [];
    if (Array.isArray(out.cuts)) {
      for (const c of out.cuts) {
        let s = typeof c.start === 'number' ? c.start : parseTimeInput(c.start);
        let e = typeof c.end === 'number' ? c.end : parseTimeInput(c.end);
        if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
        s = clamp(Math.round(s), 0, Math.max(1, duration - 5));
        e = clamp(Math.round(e), s + 1, duration);
        if (e - s < 3) continue;
        cuts.push({ start: s, end: e, title: norm(c.title || ''), caption: norm(c.caption || '') });
      }
      cuts = cuts.slice(0, MAX_CUTS);
    }
    if (cuts.length) d.cuts = cuts;
    const titles = Array.isArray(out.titles) ? out.titles.map((t) => norm(t)).filter(Boolean).slice(0, 3) : [];
    if (titles.length) { d.title = titles[0]; d.suggestions = titles; }
    if (typeof out.description === 'string' && out.description.trim()) d.description = out.description.trim();
    if (typeof out.hashtags === 'string' && out.hashtags.trim()) d.hashtags = out.hashtags.trim();
    else if (Array.isArray(out.hashtags) && out.hashtags.length) d.hashtags = out.hashtags.map((x) => x.startsWith('#') ? x : '#' + x).join(' ');
    if (typeof out.pinnedComment === 'string' && out.pinnedComment.trim()) d.pinnedComment = out.pinnedComment.trim();
    d.activeCut = 0;
    refreshInputs(); renderCuts(); renderPreview(); scheduleSave();
    toast(`🤖 Gemini 추천을 반영했어요 (컷 ${d.cuts.length}개). 대본 없이 추정한 구간이면 꼭 한 번 확인해 주세요!`, 'good');
  } catch (e) {
    toast('Gemini 자동 추출 실패: ' + (e.message || e), 'bad');
  } finally {
    btn.disabled = false; btn.textContent = old;
  }
}

/* ───────────────────────── URL loading ───────────────────────── */
async function loadSourceFromUrl(rawUrl) {
  const id = parseYouTubeId(rawUrl);
  if (!id) {
    toast('유튜브 영상 링크를 인식하지 못했어요. 예: https://www.youtube.com/watch?v=XXXXXXXXXXX', 'bad');
    return;
  }
  const d = newDraft();
  d.videoId = id;
  d.url = `https://www.youtube.com/watch?v=${id}`;
  state.draft = d;
  state.activeProjectId = d.id;
  refreshInputs(); renderCuts(); renderPreview(); renderSourceCard();
  try {
    if (state.settings.ytKey) {
      const v = await ytGet('videos', { part: 'snippet,contentDetails,statistics', id });
      const raw = (v.items || [])[0];
      if (!raw) throw new Error('NOT_FOUND');
      const m = mapVideo(raw);
      d.sourceTitle = m.title; d.sourceChannel = m.channelTitle; d.sourceDescription = m.description;
      d.sourceDuration = m.seconds || 600; d.sourceViews = m.views; d.sourceLicense = m.license;
    } else {
      try {
        const r = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(d.url)}`);
        if (r.ok) {
          const j = await r.json();
          if (j.title) d.sourceTitle = j.title;
          if (j.author_name) d.sourceChannel = j.author_name;
        }
      } catch { /* 제목은 나중에 직접 입력 가능 */ }
    }
  } catch (e) {
    toast('영상 정보를 불러오지 못했어요: ' + ytErrorMsg(e), 'bad');
  }
  generateLocalDraft({ silent: true });
  refreshInputs(); renderCuts(); renderPreview(); renderSourceCard(); scheduleSave(); syncUrl();
  toast('링크를 불러왔어요 ✨ 스마트 초안을 만들었어요', 'good');
}

function sendToMake(item) {
  const d = newDraft();
  d.videoId = item.id;
  d.demo = !!item.demo;
  d.url = item.demo ? '' : `https://www.youtube.com/watch?v=${item.id}`;
  d.sourceTitle = item.title;
  d.sourceChannel = item.channelTitle;
  d.sourceDescription = item.description || '';
  d.sourceDuration = item.seconds || 600;
  d.sourceViews = item.views || 0;
  d.sourceLicense = item.license || 'youtube';
  state.draft = d;
  state.activeProjectId = d.id;
  generateLocalDraft({ silent: true });
  refreshInputs(); renderCuts(); renderPreview(); renderSourceCard(); scheduleSave();
  switchTab('make');
  toast(item.demo ? '🧪 샘플 영상으로 초안을 만들었어요. 실제로 렌더하려면 유튜브 링크를 불러와 주세요.' : `「${truncate(item.title, 18)}」 링크와 초안을 3번 탭에 넣었어요`, 'good');
}

/* ───────────────────────── Tab 3: UI rendering ───────────────────────── */
function renderTemplates() {
  const grid = $('#templateGrid');
  grid.textContent = '';
  for (const [id, s] of Object.entries(STYLES)) {
    const sw = h('div', { class: 'tpl-swatch', style: { background: s.swatch.bg } },
      h('i', { class: 's-title', style: { background: s.swatch.titleBg, border: s.swatch.title === '#111827' ? '1px solid #111827' : '' } }),
      h('i', { class: 's-body' }),
      h('i', { class: 's-cap', style: { background: s.swatch.capBg, border: s.swatch.cap === '#111827' ? '1px solid #111827' : '' } })
    );
    const btn = h('button', { class: `tpl ${state.draft && state.draft.style === id ? 'active' : ''}`, type: 'button', dataset: { style: id }, onclick: () => selectStyle(id) },
      sw,
      h('span', { class: 'tpl-name' }, `${s.emoji} ${s.name}`, h('small', null, s.sub))
    );
    grid.append(btn);
  }
}

function selectStyle(id) {
  if (!STYLES[id]) return;
  state.draft.style = id;
  $$('#templateGrid .tpl').forEach((t) => t.classList.toggle('active', t.dataset.style === id));
  renderPreview(); scheduleSave(); scheduleUrlSync();
}

function updateHookCounter() {
  const d = state.draft;
  const len = charLen(d.title || '');
  const c = $('#hookCounter');
  if (len === 0) { c.textContent = '0 / 20자'; c.className = 'counter'; }
  else if (len <= 20) { c.textContent = `${len} / 20자 ✓ 20자 훅`, c.className = 'counter ok'; }
  else { c.textContent = `${len} / 20자 · ${len - 20}자 줄이기`, c.className = 'counter warn'; }
}

function renderSuggestions() {
  const wrap = $('#hookSuggestions');
  wrap.textContent = '';
  const d = state.draft;
  if (!d.suggestions || !d.suggestions.length) return;
  wrap.append(h('span', { class: 'hint' }, '추천 제목:'));
  d.suggestions.forEach((t) => {
    wrap.append(h('button', { class: 'chip', type: 'button', onclick: () => { d.title = t; $('#hookTitle').value = t; updateHookCounter(); renderPreview(); scheduleSave(); } }, t));
  });
}

function refreshInputs() {
  const d = state.draft;
  $('#srcUrl').value = d.url || '';
  $('#srcDuration').value = d.sourceDuration || 600;
  $('#transcriptInput').value = d.transcript || '';
  $('#hookTitle').value = d.title || '';
  $('#cropMode').value = d.cropMode || 'blur';
  $('#hashtags').value = d.hashtags || '';
  $('#descInput').value = d.description || '';
  $('#pinnedInput').value = d.pinnedComment || '';
  updateHookCounter();
  renderSuggestions();
  renderSourceCard();
  renderTemplates();
}

function cutDurLabel(c) {
  const dur = c.end - c.start;
  if (!Number.isFinite(dur) || dur <= 0) return { text: '구간 오류', bad: true };
  if (dur < 3) return { text: `${Math.round(dur * 10) / 10}초 · 너무 짧음`, bad: true };
  if (dur > 180) return { text: `${fmtDur(dur)} · 3분 초과(쇼츠는 짧게)`, bad: dur > 180 };
  return { text: `${Math.round(dur * 10) / 10}초`, bad: false };
}

function renderCuts() {
  const d = state.draft;
  const list = $('#cutsList');
  list.textContent = '';
  d.cuts.forEach((c, i) => {
    const dl = cutDurLabel(c);
    const startInput = h('input', { class: 't-input', type: 'text', value: fmtDur(c.start), inputmode: 'numeric', 'aria-label': `컷 ${i + 1} 시작` });
    const endInput = h('input', { class: 't-input', type: 'text', value: fmtDur(c.end), inputmode: 'numeric', 'aria-label': `컷 ${i + 1} 끝` });
    const durEl = h('span', { class: `cut-dur ${dl.bad ? 'bad' : ''}` }, dl.text);

    const onTime = (which, input) => {
      const v = parseTimeInput(input.value);
      if (!Number.isFinite(v)) { input.classList.add('invalid'); return; }
      input.classList.remove('invalid');
      c[which] = v;
      const dl2 = cutDurLabel(c);
      durEl.textContent = dl2.text;
      durEl.className = `cut-dur ${dl2.bad ? 'bad' : ''}`;
      if (d.activeCut === i) renderPreview();
      scheduleSave();
    };
    startInput.addEventListener('input', () => onTime('start', startInput));
    endInput.addEventListener('input', () => onTime('end', endInput));
    const blurFix = (which, input) => {
      const v = parseTimeInput(input.value);
      if (Number.isFinite(v)) { c[which] = v; input.value = fmtDur(v); input.classList.remove('invalid'); }
      scheduleSave();
    };
    startInput.addEventListener('blur', () => blurFix('start', startInput));
    endInput.addEventListener('blur', () => blurFix('end', endInput));

    const titleInput = h('input', { type: 'text', value: c.title || '', placeholder: '컷 제목 (비우면 위 상단 훅 제목 사용)', maxlength: '60' });
    titleInput.addEventListener('input', () => { c.title = titleInput.value; if (d.activeCut === i) renderPreview(); scheduleSave(); });

    const capInput = h('textarea', { placeholder: '하단 자막 (이 컷이 재생되는 동안 화면 아래에 표시)', rows: '2' }, c.caption || '');
    capInput.addEventListener('input', () => { c.caption = capInput.value; if (d.activeCut === i) renderPreview(); scheduleSave(); });

    const row = h('div', { class: `cut-row ${d.activeCut === i ? 'active' : ''}`, dataset: { i } },
      h('div', { class: 'cut-top' },
        h('span', { class: 'cut-num' }, `컷 ${i + 1}`),
        h('label', null, '시작', startInput),
        h('span', { class: 'cut-sep' }, '~'),
        h('label', null, '끝', endInput),
        durEl,
        h('span', { class: 'spacer' }),
        h('button', { class: 'cut-x', type: 'button', title: '컷 삭제', 'aria-label': `컷 ${i + 1} 삭제`, onclick: (ev) => { ev.stopPropagation(); removeCut(i); } }, '✕')
      ),
      titleInput,
      capInput
    );
    row.addEventListener('focusin', () => {
      if (d.activeCut !== i) { d.activeCut = i; $$('#cutsList .cut-row').forEach((r, j) => r.classList.toggle('active', j === i)); renderPreview(); }
    });
    row.addEventListener('click', () => {
      if (d.activeCut !== i) { d.activeCut = i; $$('#cutsList .cut-row').forEach((r, j) => r.classList.toggle('active', j === i)); renderPreview(); }
    });
    list.append(row);
  });
  $('#addCutBtn').disabled = d.cuts.length >= MAX_CUTS;
}

function addCut() {
  const d = state.draft;
  if (d.cuts.length >= MAX_CUTS) { toast(`컷은 최대 ${MAX_CUTS}개까지예요`, 'bad'); return; }
  const last = d.cuts[d.cuts.length - 1];
  const maxDur = Math.max(10, d.sourceDuration || 600);
  let s = Math.min(maxDur - 5, Math.round((last ? last.end : 0) + 2));
  if (s < 0) s = 0;
  let e = Math.min(maxDur, s + 25);
  if (e - s < 5) { s = Math.max(0, maxDur - 25); e = maxDur; }
  d.cuts.push({ start: s, end: e, title: '', caption: '' });
  d.activeCut = d.cuts.length - 1;
  renderCuts(); renderPreview(); scheduleSave();
}

function removeCut(i) {
  const d = state.draft;
  if (d.cuts.length <= 1) { toast('컷은 최소 1개는 있어야 해요', 'bad'); return; }
  d.cuts.splice(i, 1);
  d.activeCut = clamp(d.activeCut, 0, d.cuts.length - 1);
  renderCuts(); renderPreview(); scheduleSave();
}

function renderPreview() {
  const d = state.draft;
  if (!d) return;
  const s = STYLES[d.style] || STYLES.dark_news;
  const phone = $('#phonePreview');
  const idx = clamp(d.activeCut || 0, 0, d.cuts.length - 1);
  d.activeCut = idx;
  const cut = d.cuts[idx] || { start: 0, end: 30, title: '', caption: '' };

  phone.classList.toggle('crop', d.cropMode === 'crop');
  phone.style.setProperty('--phone-bg', s.phoneBg);
  phone.style.setProperty('--hook-color', s.hook.color);
  phone.style.setProperty('--hook-bg', s.hook.bg);
  phone.style.setProperty('--hook-border', s.hook.border);
  phone.style.setProperty('--hook-radius', s.hook.radius);
  phone.style.setProperty('--hook-shadow', s.hook.shadow);
  phone.style.setProperty('--hook-font', s.hook.font || 'var(--font)');
  phone.style.setProperty('--cap-color', s.caption.color);
  phone.style.setProperty('--cap-bg', s.caption.bg);
  phone.style.setProperty('--cap-border', s.caption.border);
  phone.style.setProperty('--cap-shadow', s.caption.shadow);
  phone.style.setProperty('--cap-font', s.caption.font || 'var(--font)');
  phone.style.setProperty('--accent', s.accent);

  $('#pvBar').style.display = s.showBar ? '' : 'none';
  const hookEl = $('#pvHook');
  hookEl.style.fontWeight = String(s.hook.weight || 800);
  hookEl.style.letterSpacing = s.hook.spacing || '-0.01em';
  const capEl = $('#pvCaption');
  capEl.style.fontWeight = String(s.caption.weight || 700);

  const hookText = norm(cut.title) || norm(d.title);
  hookEl.textContent = hookText || '(상단 훅 제목을 입력하세요)';
  hookEl.style.opacity = hookText ? '1' : '0.55';
  const capText = norm(cut.caption);
  capEl.textContent = capText || '(하단 자막을 입력하세요)';
  capEl.style.opacity = capText ? '1' : '0.55';

  // 썸네일
  const hi = draftThumbHi(d);
  const imgEl = $('#pvImg'), bgEl = $('#pvBg'), emptyEl = $('#pvEmpty');
  if (hi) {
    let triedFallback = false;
    imgEl.onerror = () => {
      if (!triedFallback && !d.demo) { triedFallback = true; imgEl.src = draftThumb(d); bgEl.src = draftThumb(d); }
      else { imgEl.style.display = 'none'; bgEl.style.display = 'none'; emptyEl.style.display = ''; }
    };
    if (imgEl.getAttribute('src') !== hi) { imgEl.src = hi; bgEl.src = d.demo ? hi : hi; bgEl.onerror = () => { bgEl.src = draftThumb(d); }; }
    imgEl.style.display = ''; bgEl.style.display = ''; emptyEl.style.display = 'none';
  } else {
    imgEl.removeAttribute('src'); bgEl.removeAttribute('src');
    imgEl.style.display = 'none'; bgEl.style.display = 'none'; emptyEl.style.display = '';
  }

  const dur = Math.max(0, (Number(cut.end) || 0) - (Number(cut.start) || 0));
  $('#pvInfo').textContent = `컷 ${idx + 1}/${d.cuts.length} · ${fmtDur(dur)}`;
  $('#pvIdx').textContent = `컷 ${idx + 1} / ${d.cuts.length}`;
  $('#pvPrev').disabled = idx <= 0;
  $('#pvNext').disabled = idx >= d.cuts.length - 1;
  $('#pvProgress').style.width = `${((idx + 1) / Math.max(1, d.cuts.length)) * 100}%`;
  $('#pvStyleName').textContent = `${s.emoji} ${s.name}`;
  $('#pvCropName').textContent = d.cropMode === 'crop' ? '중앙 크롭(9:16 꽉 채움)' : '블러 배경 + 원본 전체';
  const total = d.cuts.reduce((a, c) => a + Math.max(0, (Number(c.end) || 0) - (Number(c.start) || 0)), 0);
  $('#pvTotalDur').textContent = `${fmtDur(total)} (${d.cuts.length}컷)`;
}

/* ───────────────────────── Project library (30일 보관) ───────────────────────── */
function loadProjectsFromStorage() {
  const now = Date.now();
  const arr = lsGet(LS_PROJECTS, []);
  return (Array.isArray(arr) ? arr : [])
    .filter((p) => p && p.id && p.updatedAt && now - p.updatedAt < PROJECT_TTL_MS)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
function persistProjects() { lsSet(LS_PROJECTS, state.projects); }

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 650);
}
function flushSave() {
  const d = state.draft;
  if (!d) return;
  const hasContent = !!(d.videoId || d.title || d.url || d.description || d.cuts.some((c) => c.caption || c.title));
  d.updatedAt = Date.now();
  let arr = state.projects.filter((p) => p.id !== d.id);
  if (hasContent) arr.unshift(JSON.parse(JSON.stringify(d)));
  arr.sort((a, b) => b.updatedAt - a.updatedAt);
  state.projects = arr.slice(0, 30);
  persistProjects();
  lsSet(LS_ACTIVE, d.id);
  renderLibrary();
  syncUrl();
}

function timeAgoMs(ts) {
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const hh = Math.round(m / 60);
  if (hh < 24) return `${hh}시간 전`;
  return `${Math.round(hh / 24)}일 전`;
}
function expiryLeft(ts) {
  const days = Math.ceil((ts + PROJECT_TTL_MS - Date.now()) / 86400000);
  return days > 0 ? `${days}일 남음` : '만료';
}

function renderLibrary() {
  const list = $('#libraryList');
  list.textContent = '';
  if (!state.projects.length) {
    list.append(h('div', { class: 'lib-empty' }, '아직 저장된 작업이 없어요. 링크를 불러오거나 문구를 수정하면 여기에 자동 저장돼요.'));
    return;
  }
  state.projects.forEach((p) => {
    const s = STYLES[p.style] || STYLES.dark_news;
    const isCur = state.draft && p.id === state.draft.id;
    const name = p.title || p.sourceTitle || '제목 없는 프로젝트';
    list.append(h('div', { class: `lib-item ${isCur ? 'current' : ''}` },
      h('div', { class: 'lib-info' },
        h('p', { class: 'lib-name' }, (isCur ? '● ' : '') + name),
        h('p', { class: 'lib-sub' }, `${s.emoji} ${s.name} · ${p.cuts.length}컷 · ${timeAgoMs(p.updatedAt)} · ${expiryLeft(p.updatedAt)}`)
      ),
      h('button', { class: 'btn small', type: 'button', onclick: () => loadProject(p.id) }, '불러오기'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => deleteProject(p.id) }, '삭제')
    ));
  });
}

function loadProject(id) {
  const p = state.projects.find((x) => x.id === id);
  if (!p) return;
  state.draft = ensureDraftShape(JSON.parse(JSON.stringify(p)));
  state.activeProjectId = p.id;
  refreshInputs(); renderCuts(); renderPreview(); renderLibrary();
  switchTab('make');
  syncUrl();
  toast(`📂 「${truncate(p.title || p.sourceTitle || '프로젝트', 20)}」 불러왔어요`, 'good');
}

function deleteProject(id) {
  state.projects = state.projects.filter((p) => p.id !== id);
  persistProjects();
  if (state.draft && state.draft.id === id) {
    state.draft = newDraft();
    state.activeProjectId = state.draft.id;
    refreshInputs(); renderCuts(); renderPreview();
  }
  renderLibrary();
  syncUrl();
  toast('🗑 보관함에서 삭제했어요');
}

function startNewProject() {
  state.draft = newDraft();
  state.activeProjectId = state.draft.id;
  refreshInputs(); renderCuts(); renderPreview(); renderLibrary();
  syncUrl();
  toast('🆕 새 프로젝트를 시작했어요');
}

/* ───────────────────────── SRT / meta / zip ───────────────────────── */
function pad2(n, w = 2) { return String(n).padStart(w, '0'); }
function srtTime(sec) {
  sec = Math.max(0, sec);
  const ms = Math.round(sec * 1000);
  const hh = Math.floor(ms / 3600000), mm = Math.floor((ms % 3600000) / 60000), ss = Math.floor((ms % 60000) / 1000), r = ms % 1000;
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)},${pad2(r, 3)}`;
}
function splitCaptionLines(cap) {
  const raw = String(cap || '').replace(/\r/g, '').trim();
  if (!raw) return [];
  const out = [];
  for (const ln of raw.split(/\n+/).map((s) => s.trim()).filter(Boolean)) {
    if (charLen(ln) <= 26) { out.push(ln); continue; }
    const sentences = ln.match(/[^.!?~。]+[.!?~。]*/g) || [ln];
    for (const sn of sentences) {
      const s = norm(sn);
      if (!s) continue;
      if (charLen(s) <= 26) { out.push(s); continue; }
      let cur = '';
      for (const w of s.split(/\s+/)) {
        if (charLen((cur + ' ' + w).trim()) > 22 && cur) { out.push(cur); cur = w; }
        else cur = cur ? cur + ' ' + w : w;
      }
      if (cur) out.push(cur);
    }
  }
  return out;
}
function buildSrtForCut(cut) {
  const dur = Math.max(0.5, (Number(cut.end) || 0) - (Number(cut.start) || 0));
  const lines = splitCaptionLines(cut.caption);
  if (!lines.length) return '';
  const total = lines.reduce((a, l) => a + Math.max(4, charLen(l)), 0);
  let t = 0, n = 0;
  const out = [];
  lines.forEach((line, i) => {
    const share = Math.max(4, charLen(line)) / total;
    const end = i === lines.length - 1 ? dur : Math.min(dur, t + dur * share);
    if (end - t >= 0.15) { n += 1; out.push(`${n}\n${srtTime(t)} --> ${srtTime(end)}\n${line}\n`); }
    t = end;
  });
  return out.join('\n');
}

function buildPayload() {
  const d = state.draft;
  const cuts = d.cuts.map((c) => ({
    start: Math.round((Number(c.start) || 0) * 10) / 10,
    end: Math.round((Number(c.end) || 0) * 10) / 10,
    title: c.title || '',
    caption: c.caption || ''
  }));
  return {
    youtube_url: d.url || (d.videoId && !d.demo ? `https://www.youtube.com/watch?v=${d.videoId}` : ''),
    cuts_json: JSON.stringify(cuts),
    title: d.title || '',
    crop_mode: d.cropMode === 'crop' ? 'crop' : 'blur',
    style: STYLES[d.style] ? d.style : 'dark_news',
    hashtags: d.hashtags || '',
    description: d.description || '',
    pinned_comment: d.pinnedComment || ''
  };
}

function buildMeta() {
  const d = state.draft;
  const s = STYLES[d.style] || STYLES.dark_news;
  return {
    generator: 'shortscut-web',
    version: '1.0',
    createdAt: new Date().toISOString(),
    source: {
      url: d.url || '', videoId: d.videoId || '', title: d.sourceTitle || '', channel: d.sourceChannel || '',
      durationSec: d.sourceDuration || 0, license: d.sourceLicense || ''
    },
    style: d.style || 'dark_news', styleName: s.name,
    cropMode: d.cropMode === 'crop' ? 'crop' : 'blur',
    title: d.title || '',
    hashtags: d.hashtags || '',
    description: d.description || '',
    pinnedComment: d.pinnedComment || '',
    render: { width: 1080, height: 1920, fps: 30, audioLufs: -14, background: d.cropMode === 'crop' ? 'crop' : 'blur' },
    shorts: d.cuts.map((c, i) => ({
      index: i + 1,
      start: Math.round((Number(c.start) || 0) * 10) / 10,
      end: Math.round((Number(c.end) || 0) * 10) / 10,
      durationSec: Math.round(((Number(c.end) || 0) - (Number(c.start) || 0)) * 10) / 10,
      title: c.title || d.title || '',
      caption: c.caption || '',
      file: `output/short_${i + 1}.mp4`,
      srt: `output/short_${i + 1}.srt`,
      thumbnail: `output/thumbnail_${i + 1}.jpg`
    }))
  };
}

function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1500);
}
function downloadText(name, text, mime = 'text/plain;charset=utf-8') {
  downloadBlob(name, new Blob([text], { type: mime }));
}

/* 최소 ZIP writer (store 방식 · UTF-8) — 외부 라이브러리 없이 패키지 묶기 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(files) {
  const enc = new TextEncoder();
  const chunks = [], central = [];
  const now = new Date();
  const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
  const dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
  let offset = 0;
  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const data = enc.encode(f.text);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true); lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    chunks.push(local, data);
    const c = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true); cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true); cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true); cv.setUint16(36, 0, true); cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
    c.set(nameBytes, 46);
    central.push(c);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((a, b) => a + b.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
  return new Blob([...chunks, ...central, end], { type: 'application/zip' });
}

function safeFileBase() {
  const d = state.draft;
  const id = d.videoId && !d.demo ? d.videoId : 'project';
  const ts = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  return `shortscut_${id}_${ts}`;
}

function downloadActiveSrt() {
  const d = state.draft;
  const i = clamp(d.activeCut || 0, 0, d.cuts.length - 1);
  const srt = buildSrtForCut(d.cuts[i]);
  if (!srt) { toast('자막이 비어 있어요. 하단 자막을 먼저 입력해 주세요.', 'bad'); return; }
  const name = d.cuts.length > 1 ? `short_${i + 1}.srt` : 'short_1.srt';
  downloadText(name, srt, 'application/x-subrip;charset=utf-8');
  toast(`⬇ ${name} (컷 ${i + 1} 자막) 다운로드 완료`, 'good');
}

function downloadPackage() {
  const d = state.draft;
  const meta = buildMeta();
  const payload = buildPayload();
  const files = [
    { name: 'meta.json', text: JSON.stringify(meta, null, 2) },
    { name: 'payload.json', text: JSON.stringify(payload, null, 2) }
  ];
  d.cuts.forEach((c, i) => {
    files.push({ name: `short_${i + 1}.srt`, text: buildSrtForCut(c) || '1\n00:00:00,000 --> 00:00:01,000\n\n' });
  });
  files.push({
    name: 'README.txt',
    text: [
      '쇼츠컷 컷편집 패키지',
      '=====================',
      '',
      '1) 집 PC(Windows): 이 폴더에서 run_local.bat payload.json 실행',
      '   (사전 준비: Python 3, FFmpeg, yt-dlp — README 참고)',
      '',
      '2) GitHub Actions: GitHub 저장소 Actions 탭 → "cut-shorts" → Run workflow에',
      '   payload.json의 값을 붙여넣거나, 웹앱의 「GitHub Actions 실행」 버튼 사용',
      '',
      '3) 결과: output/short_1.mp4 ... + meta.json + short_N.srt + thumbnail_N.jpg',
      '',
      `스타일: ${meta.styleName} / 화면 배치: ${meta.cropMode} / 컷 ${d.cuts.length}개`,
      `제목: ${meta.title}`
    ].join('\n')
  });
  downloadBlob(`${safeFileBase()}_package.zip`, makeZip(files));
  toast('📦 패키지(zip: meta.json + payload.json + .srt) 다운로드 완료', 'good');
}

function downloadLocalJson() {
  downloadText('payload.json', JSON.stringify(buildPayload(), null, 2), 'application/json;charset=utf-8');
  toast('💾 payload.json 다운로드 완료 — run_local.bat payload.json 으로 실행하세요', 'good');
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fallthrough */ }
  try {
    const ta = h('textarea', { style: { position: 'fixed', top: '-1000px', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

async function copyActionsJson() {
  const payload = buildPayload();
  if (!payload.youtube_url) { toast('먼저 유튜브 영상 링크를 불러와 주세요', 'bad'); return; }
  const ok = await copyText(JSON.stringify(payload, null, 2));
  toast(ok ? '📋 GitHub Actions 입력 JSON을 복사했어요 — Actions → cut-shorts → Run workflow에 붙여넣으세요' : '복사에 실패했어요. 패키지(zip)의 payload.json을 사용해 주세요.', ok ? 'good' : 'bad');
}

async function dispatchActions() {
  const s = state.settings;
  if (!s.ghToken) { openSettings(); toast('GitHub PAT를 먼저 넣어 주세요 (설정 ⚙️)', 'bad'); return; }
  const payload = buildPayload();
  if (!payload.youtube_url) { toast('먼저 유튜브 영상 링크를 불러와 주세요 (데모 샘플은 실행할 수 없어요)', 'bad'); return; }
  const cuts = JSON.parse(payload.cuts_json);
  if (!cuts.length || cuts.some((c) => !(c.end > c.start))) { toast('컷 구간(시작~끝)을 확인해 주세요. 끝이 시작보다 커야 해요.', 'bad'); return; }
  const repo = (s.ghRepo || DEFAULT_REPO).trim();
  const btn = $('#runGhaBtn');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '🚀 실행 요청 보내는 중...';
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/cut-shorts.yml/dispatches`, {
      method: 'POST',
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${s.ghToken}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ref: 'main', inputs: payload })
    });
    if (res.status === 204) {
      toast('🚀 GitHub Actions 실행 요청 완료! 1~2분 뒤 Actions 탭 → 최신 실행 → Artifacts에서 shorts-mp4를 받으세요', 'good');
      const hint = $('#ghaHint');
      hint.textContent = '';
      hint.append(document.createTextNode('실행 기록: '));
      hint.append(h('a', { href: `https://github.com/${repo}/actions/workflows/cut-shorts.yml`, target: '_blank', rel: 'noopener' }, `github.com/${repo}/actions`));
      hint.append(document.createTextNode(' → 최신 실행 → Artifacts → shorts-mp4'));
    } else {
      const data = await res.json().catch(() => ({}));
      const m = data.message || `GitHub API 오류 (${res.status})`;
      if (res.status === 401) throw new Error('GitHub PAT가 올바르지 않거나 만료됐어요.');
      if (res.status === 403) throw new Error('권한이 부족해요 — Fine-grained PAT에 Actions: Read and write, Contents: Read 권한이 필요해요.');
      if (res.status === 404) throw new Error(`저장소/워크플로우를 찾을 수 없어요 (${repo} · cut-shorts.yml). 저장소 이름과 PAT 권한을 확인해 주세요.`);
      if (res.status === 422) throw new Error('워크플로우 입력값이 거부됐어요: ' + m);
      throw new Error(m);
    }
  } catch (e) {
    toast('실행 실패: ' + (e.message || e), 'bad');
  } finally {
    btn.disabled = false; btn.textContent = old;
  }
}

/* ───────────────────────── Settings modal ───────────────────────── */
function openSettings() {
  const s = state.settings;
  $('#setYtKey').value = s.ytKey || '';
  $('#setGemKey').value = s.geminiKey || '';
  $('#setGhToken').value = s.ghToken || '';
  $('#setGhRepo').value = s.ghRepo || DEFAULT_REPO;
  $('#settingsModal').classList.add('open');
}
function closeSettings() { $('#settingsModal').classList.remove('open'); }
function saveSettings() {
  state.settings = {
    ytKey: $('#setYtKey').value.trim(),
    geminiKey: $('#setGemKey').value.trim(),
    ghToken: $('#setGhToken').value.trim(),
    ghRepo: ($('#setGhRepo').value.trim() || DEFAULT_REPO)
  };
  lsSet(LS_SETTINGS, state.settings);
  updateSettingsUI();
  closeSettings();
  toast('💾 설정을 저장했어요 (이 브라우저에만)', 'good');
  if (state.settings.ytKey) {
    state.trend.loaded = false; state.cc.loaded = false;
    fetchTrend();
    if (state.tab === 'cc') fetchCC();
  } else {
    state.trend.loaded = false; state.cc.loaded = false;
    fetchTrend();
    if (state.tab === 'cc') fetchCC();
  }
}
function loadSettings() {
  const s = lsGet(LS_SETTINGS, null);
  const base = { ytKey: '', geminiKey: '', ghToken: '', ghRepo: DEFAULT_REPO };
  if (!s || typeof s !== 'object') return base;
  return { ytKey: String(s.ytKey || ''), geminiKey: String(s.geminiKey || ''), ghToken: String(s.ghToken || ''), ghRepo: String(s.ghRepo || DEFAULT_REPO) };
}

/* ───────────────────────── URL state · 공유 ─────────────────────────
   현재 탭·검색 조건·영상/템플릿/초안 상태를 ?tab=...&v=...&tpl=...&d=... 로 실시간 반영해
   주소창 그대로(브라우저 공유 메뉴 포함) 현재 화면이 공유되게 합니다. */
function b64uEnc(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64uDec(str) {
  let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
let urlSyncTimer = null;
function scheduleUrlSync() {
  clearTimeout(urlSyncTimer);
  urlSyncTimer = setTimeout(syncUrl, 300);
}
function draftToParam(d) {
  if (!d) return '';
  const hasContent = !!(d.videoId || d.title || d.url || d.description || d.hashtags || d.transcript ||
    (d.cuts || []).some((c) => c.caption || c.title));
  if (!hasContent) return '';
  const o = {
    id: d.id, u: d.url || '', v: d.videoId || '', dm: d.demo ? 1 : 0, st: d.style || 'dark_news',
    ti: d.title || '', sd: d.sourceDuration || 600, sti: d.sourceTitle || '', sc: d.sourceChannel || '',
    sv: d.sourceViews || 0, sl: d.sourceLicense || '', cr: d.cropMode || 'blur', hs: d.hashtags || '',
    ds: d.description || '', pc: d.pinnedComment || '', tr: d.transcript || '', ac: d.activeCut || 0,
    c: (d.cuts || []).map((c) => [Number(c.start) || 0, Number(c.end) || 0, c.title || '', c.caption || ''])
  };
  return b64uEnc(JSON.stringify(o));
}
function draftFromParam(enc) {
  try {
    const o = JSON.parse(b64uDec(enc));
    if (!o || typeof o !== 'object') return null;
    const d = newDraft();
    if (typeof o.id === 'string' && o.id.startsWith('p_')) d.id = o.id;
    d.url = String(o.u || '');
    d.videoId = String(o.v || '');
    d.demo = !!o.dm;
    d.sourceTitle = String(o.sti || '');
    d.sourceChannel = String(o.sc || '');
    d.sourceDuration = Math.max(1, Number(o.sd) || 600);
    d.sourceViews = Number(o.sv) || 0;
    d.sourceLicense = String(o.sl || '');
    d.title = String(o.ti || '');
    d.style = STYLES[o.st] ? o.st : 'dark_news';
    d.cropMode = o.cr === 'crop' ? 'crop' : 'blur';
    d.hashtags = String(o.hs || '');
    d.description = String(o.ds || '');
    d.pinnedComment = String(o.pc || '');
    d.transcript = String(o.tr || '');
    if (Array.isArray(o.c) && o.c.length) {
      d.cuts = o.c.slice(0, MAX_CUTS).map((c) => ({
        start: Number(c[0]) || 0, end: Number(c[1]) || 30, title: String(c[2] || ''), caption: String(c[3] || '')
      }));
    }
    d.suggestions = [];
    d.activeCut = clamp(Number(o.ac) || 0, 0, d.cuts.length - 1);
    return ensureDraftShape(d);
  } catch { return null; }
}
function buildShareParams() {
  const usp = new URLSearchParams();
  const tab = state.tab || 'trend';
  usp.set('tab', tab);
  if (tab === 'trend') {
    const t = state.trend;
    if (t.mode === 'search') usp.set('mode', 'search');
    if (t.keyword && t.keyword.trim()) usp.set('q', t.keyword.trim());
    if (t.region && t.region !== 'KR') usp.set('region', t.region);
    if (t.period && t.period !== '168') usp.set('period', t.period);
    if (t.category !== '20') usp.set('cat', t.category === '' ? 'all' : t.category);
    if (t.sort && t.sort !== 'vph') usp.set('sort', t.sort);
  } else if (tab === 'cc') {
    const c = state.cc;
    if (c.keyword && c.keyword.trim() && c.keyword.trim() !== '게임') usp.set('q', c.keyword.trim());
    if (c.duration && c.duration !== 'medium') usp.set('dur', c.duration);
    if (c.period !== '720') usp.set('period', c.period === '' ? 'all' : c.period);
    if (c.sort && c.sort !== 'views') usp.set('sort', c.sort);
    if (c.ccOnly === false) usp.set('cco', '0');
  } else if (tab === 'make') {
    const d = state.draft;
    if (d && d.videoId) usp.set('v', d.videoId);
    if (d && d.style) usp.set('tpl', d.style);
    const param = draftToParam(d);
    if (param) usp.set('d', param);
  }
  return usp;
}
function syncUrl() {
  clearTimeout(urlSyncTimer);
  try {
    const qs = buildShareParams().toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
  } catch { /* URL 동기화 실패는 무시 */ }
}
function applyRestoredQuery() {
  let usp;
  try { usp = new URLSearchParams(location.search || ''); } catch { return { tab: 'trend' }; }
  const tabRaw = usp.get('tab');
  const tab = (tabRaw === 'cc' || tabRaw === 'make' || tabRaw === 'trend') ? tabRaw : 'trend';
  const t = state.trend, c = state.cc;
  const hasOpt = (sel, v) => { const el = $(sel); return !!el && [...el.options].some((o) => o.value === v); };
  if (tab === 'trend') {
    if (usp.get('mode') === 'search') t.mode = 'search';
    if (usp.get('q')) t.keyword = usp.get('q') || '';
    const rg = usp.get('region'); if (rg && hasOpt('#trendRegion', rg)) t.region = rg;
    const per = usp.get('period'); if (per && hasOpt('#trendPeriod', per)) t.period = per;
    const cat = usp.get('cat');
    if (cat != null) { const cv = cat === 'all' ? '' : cat; if (hasOpt('#trendCategory', cv)) t.category = cv; }
    const ts = usp.get('sort'); if (ts && SORTERS[ts]) t.sort = ts;
  } else if (tab === 'cc') {
    if (usp.get('q')) c.keyword = usp.get('q') || '';
    const dur = usp.get('dur'); if (dur && hasOpt('#ccDuration', dur)) c.duration = dur;
    const per = usp.get('period');
    if (per != null) { const pv = per === 'all' ? '' : per; if (hasOpt('#ccPeriod', pv)) c.period = pv; }
    const cs = usp.get('sort'); if (cs && SORTERS[cs]) c.sort = cs;
    if (usp.get('cco') === '0') c.ccOnly = false;
  } else if (tab === 'make') {
    const enc = usp.get('d');
    let d = enc ? draftFromParam(enc) : null;
    const v = usp.get('v');
    if (!d && v) {
      d = newDraft();
      d.videoId = String(v).slice(0, 20);
      d.url = 'https://www.youtube.com/watch?v=' + d.videoId;
    }
    if (d) {
      if (usp.get('tpl') && STYLES[usp.get('tpl')]) d.style = usp.get('tpl');
      if (v && !d.videoId) d.videoId = String(v).slice(0, 20);
      state.draft = ensureDraftShape(d);
      state.activeProjectId = state.draft.id;
    }
  }
  // 컨트롤 UI에 복원값 반영
  if ($('#trendKeyword')) $('#trendKeyword').value = t.keyword || '';
  $$('#trendMode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === t.mode));
  if ($('#trendKeywordField')) $('#trendKeywordField').style.display = t.mode === 'search' ? '' : 'none';
  if ($('#trendCategoryField')) $('#trendCategoryField').style.display = t.mode === 'search' ? 'none' : '';
  if ($('#trendRegion')) $('#trendRegion').value = t.region;
  if ($('#trendPeriod')) $('#trendPeriod').value = t.period;
  if ($('#trendCategory')) $('#trendCategory').value = t.category;
  if ($('#trendSort')) $('#trendSort').value = t.sort;
  if ($('#ccKeyword')) $('#ccKeyword').value = c.keyword || '';
  if ($('#ccDuration')) $('#ccDuration').value = c.duration;
  if ($('#ccPeriod')) $('#ccPeriod').value = c.period;
  if ($('#ccSort')) $('#ccSort').value = c.sort;
  if ($('#ccOnly')) $('#ccOnly').checked = !!c.ccOnly;
  return { tab };
}
function showShareBox(url) {
  let box = $('#shareLinkBox');
  if (!box) {
    box = h('div', { id: 'shareLinkBox', class: 'share-link-box' },
      h('div', { class: 'slb-title' }, '🔗 공유 링크가 준비됐어요'),
      h('div', { class: 'slb-url' }, url),
      h('div', { class: 'slb-row' },
        h('button', { class: 'btn small', type: 'button', onclick: async () => { const ok = await copyText(box.querySelector('.slb-url').textContent); toast(ok ? '링크를 복사했어요' : '길게 눌러 복사해 주세요', ok ? 'good' : 'bad'); } }, '복사하기'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => box.classList.remove('on') }, '닫기')
      )
    );
    document.body.append(box);
  }
  box.querySelector('.slb-url').textContent = url;
  box.classList.add('on');
  clearTimeout(showShareBox._t);
  showShareBox._t = setTimeout(() => box.classList.remove('on'), 12000);
}
async function shareCurrentScreen() {
  syncUrl();
  const url = location.href;
  const TAB_NAME = { trend: '실시간 인기', cc: '롱폼 · CC', make: '링크 → 쇼츠 제작' };
  const tabName = TAB_NAME[state.tab] || TAB_NAME.trend;
  let text = '✂️ 쇼츠컷 · ' + tabName;
  if (state.tab === 'make' && state.draft) {
    const label = state.draft.title || state.draft.sourceTitle;
    if (label) text += ' · ' + truncate(label, 30);
  } else if (state.tab === 'trend' && state.trend.mode === 'search' && state.trend.keyword) {
    text += ' · "' + state.trend.keyword + '"';
  } else if (state.tab === 'cc' && state.cc.keyword) {
    text += ' · "' + state.cc.keyword + '"';
  }
  if (navigator.share) {
    try { await navigator.share({ title: '쇼츠컷 · ' + tabName, text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const ok = await copyText(text + '\n' + url);
  showShareBox(url);
  toast(ok ? '공유 링크를 복사했어요 · 카톡에 붙여넣기' : '아래 링크를 길게 눌러 복사해 주세요', ok ? 'good' : '');
}

/* ───────────────────────── Toast ───────────────────────── */
function toast(msg, kind = '') {
  const wrap = $('#toastWrap');
  const el = h('div', { class: `toast ${kind}` }, msg);
  wrap.append(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, 4200);
}

/* ───────────────────────── Event wiring ───────────────────────── */
function bindEvents() {
  // tabs
  $$('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  // 현재 화면 공유
  const shareBtn = $('#btnShare');
  if (shareBtn) shareBtn.addEventListener('click', shareCurrentScreen);
  // 검색 조건이 바뀌면 주소도 잠시 뒤 맞춥니다 (탭 전환·초안 편집 외 경로)
  document.addEventListener('click', () => scheduleUrlSync(), true);
  document.addEventListener('change', () => scheduleUrlSync(), true);

  // settings
  $('#btnSettings').addEventListener('click', openSettings);
  $('#setClose').addEventListener('click', closeSettings);
  $('#settingsModal').addEventListener('click', (e) => { if (e.target.id === 'settingsModal') closeSettings(); });
  $('#setSave').addEventListener('click', saveSettings);
  $('#setClear').addEventListener('click', () => {
    ['#setYtKey', '#setGemKey', '#setGhToken'].forEach((sel) => { $(sel).value = ''; });
    toast('입력된 키를 비웠어요. 「저장」을 눌러야 반영돼요');
  });
  $$('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
    const inp = $('#' + b.dataset.toggle);
    inp.type = inp.type === 'password' ? 'text' : 'password';
  }));

  // trend controls
  $$('#trendMode button').forEach((b) => b.addEventListener('click', () => {
    state.trend.mode = b.dataset.mode;
    $$('#trendMode button').forEach((x) => x.classList.toggle('active', x === b));
    const isSearch = state.trend.mode === 'search';
    $('#trendKeywordField').style.display = isSearch ? '' : 'none';
    $('#trendCategoryField').style.display = isSearch ? 'none' : '';
    if (!isSearch || state.trend.keyword.trim()) fetchTrend();
  }));
  $('#trendRegion').addEventListener('change', (e) => { state.trend.region = e.target.value; fetchTrend(); });
  $('#trendPeriod').addEventListener('change', (e) => { state.trend.period = e.target.value; fetchTrend(); });
  $('#trendCategory').addEventListener('change', (e) => { state.trend.category = e.target.value; fetchTrend(); });
  $('#trendSort').addEventListener('change', (e) => {
    state.trend.sort = e.target.value;
    state.trend.items = sortItems(state.trend.items, state.trend.sort);
    renderTrend();
  });
  $('#trendSearchBtn').addEventListener('click', () => { state.trend.keyword = $('#trendKeyword').value; fetchTrend(); });
  $('#trendKeyword').addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.trend.keyword = e.target.value; fetchTrend(); } });
  $$('#trendChips .chip').forEach((b) => b.addEventListener('click', () => {
    state.trend.mode = 'search';
    $$('#trendMode button').forEach((x) => x.classList.toggle('active', x.dataset.mode === 'search'));
    $('#trendKeywordField').style.display = '';
    $('#trendCategoryField').style.display = 'none';
    $('#trendKeyword').value = b.dataset.kw;
    state.trend.keyword = b.dataset.kw;
    $$('#trendChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    fetchTrend();
  }));
  $('#trendKeyword').addEventListener('input', () => $$('#trendChips .chip').forEach((x) => x.classList.remove('active')));

  // cc controls
  $('#ccSearchBtn').addEventListener('click', () => { state.cc.keyword = $('#ccKeyword').value; fetchCC(); });
  $('#ccKeyword').addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.cc.keyword = e.target.value; fetchCC(); } });
  $('#ccDuration').addEventListener('change', (e) => { state.cc.duration = e.target.value; fetchCC(); });
  $('#ccPeriod').addEventListener('change', (e) => { state.cc.period = e.target.value; fetchCC(); });
  $('#ccOnly').addEventListener('change', (e) => { state.cc.ccOnly = e.target.checked; fetchCC(); });
  $('#ccSort').addEventListener('change', (e) => {
    state.cc.sort = e.target.value;
    state.cc.items = sortItems(state.cc.items, state.cc.sort);
    renderCC();
  });
  $$('#ccChips .chip').forEach((b) => b.addEventListener('click', () => {
    $('#ccKeyword').value = b.dataset.kw;
    state.cc.keyword = b.dataset.kw;
    $$('#ccChips .chip').forEach((x) => x.classList.toggle('active', x === b));
    fetchCC();
  }));

  // tab 3 source
  $('#srcLoadBtn').addEventListener('click', () => loadSourceFromUrl($('#srcUrl').value));
  $('#srcUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadSourceFromUrl(e.target.value); });
  $('#srcDuration').addEventListener('change', (e) => {
    const v = Number(e.target.value);
    if (Number.isFinite(v) && v > 0) { state.draft.sourceDuration = Math.round(v); renderPreview(); scheduleSave(); }
  });
  $('#transcriptInput').addEventListener('input', (e) => { state.draft.transcript = e.target.value; scheduleSave(); });

  // tab 3 draft fields
  $('#hookTitle').addEventListener('input', (e) => { state.draft.title = e.target.value; updateHookCounter(); renderPreview(); scheduleSave(); });
  $('#cropMode').addEventListener('change', (e) => { state.draft.cropMode = e.target.value === 'crop' ? 'crop' : 'blur'; renderPreview(); scheduleSave(); });
  $('#hashtags').addEventListener('input', (e) => { state.draft.hashtags = e.target.value; scheduleSave(); });
  $('#descInput').addEventListener('input', (e) => { state.draft.description = e.target.value; scheduleSave(); });
  $('#pinnedInput').addEventListener('input', (e) => { state.draft.pinnedComment = e.target.value; scheduleSave(); });

  // cuts
  $('#addCutBtn').addEventListener('click', addCut);
  $('#localDraftBtn').addEventListener('click', () => {
    generateLocalDraft();
    refreshInputs(); renderCuts(); renderPreview(); scheduleSave();
  });
  $('#geminiDraftBtn').addEventListener('click', geminiExtract);

  // preview nav
  $('#pvPrev').addEventListener('click', () => {
    if (state.draft.activeCut > 0) { state.draft.activeCut -= 1; renderCuts(); renderPreview(); scheduleSave(); }
  });
  $('#pvNext').addEventListener('click', () => {
    if (state.draft.activeCut < state.draft.cuts.length - 1) { state.draft.activeCut += 1; renderCuts(); renderPreview(); scheduleSave(); }
  });

  // actions
  $('#srtBtn').addEventListener('click', downloadActiveSrt);
  $('#pkgBtn').addEventListener('click', downloadPackage);
  $('#jsonBtn').addEventListener('click', copyActionsJson);
  $('#localJsonBtn').addEventListener('click', downloadLocalJson);
  $('#runGhaBtn').addEventListener('click', dispatchActions);

  // library
  $('#newProjectBtn').addEventListener('click', startNewProject);

  // footer link counts? no
}

/* ───────────────────────── Init ───────────────────────── */
function init() {
  state.settings = loadSettings();
  state.projects = loadProjectsFromStorage();
  // 30일 지난 작업은 정리해 저장
  persistProjects();

  const activeId = (() => { try { return JSON.parse(localStorage.getItem(LS_ACTIVE) || 'null'); } catch { return null; } })();
  const active = activeId ? state.projects.find((p) => p.id === activeId) : null;
  state.draft = active ? ensureDraftShape(JSON.parse(JSON.stringify(active))) : newDraft();
  state.activeProjectId = state.draft.id;

  const restored = applyRestoredQuery();
  bindEvents();
  updateSettingsUI();
  renderLibrary();
  refreshInputs();
  renderCuts();
  renderPreview();
  renderTrend();
  if (restored.tab && restored.tab !== 'trend') switchTab(restored.tab);
  fetchTrend();
  syncUrl();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
