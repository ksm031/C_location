/**
 * 라벨 그리기 (브라우저 캔버스).
 *
 * 영수증처럼 아래로 길어진다:
 *
 *   [재고조사]        신고시각 신고자
 *   토트번호
 *   토트번호의 CODE 93 (2mm 높이)
 *   ─────────────────────────────
 *   확인 상품
 *   상품이름
 *   바코드
 *   ▓QR▓  찾아야 하는 개수
 *   ═════════════════════════════
 *   로케이션 12곳
 *   ─────────────────────────────
 *   32A10 43 501 □
 *            502 □
 *
 *   가로 = 인쇄 폭 (기본 384 dots = 48mm, 설정에서 줄일 수 있다) · 세로 = 내용만큼 (연속 용지)
 *   로케이션은 한 줄로 끊김 없이 내려간다.
 *
 * 상품 바코드는 QR 이 기본이고 CODE 128 · 93 으로 바꿀 수 있다. 영문 섞인 상품 바코드는 CODE128 로 48mm 폭에
 * 안 들어가는데(52mm 이상), QR 은 2cm 안쪽에 들어간다. 로케이션은 글자로만 적는다.
 *
 * 좌표는 모두 8 dots/mm(203dpi) 기준이다. 해상도가 더 높은 프린터(304dpi = 12 dots/mm)는 캔버스를 그만큼
 * 키워서(배율 1.5) 그린다 — 글자는 그 해상도로 또렷하게 나오고, QR·막대는 실제 점(dot)에 맞춰 칠한다.
 *
 * 한글은 브라우저가 그리므로 프린터 폰트 문제가 없다. 그린 뒤 흑/백으로 가른(1비트)
 * 그림이 그대로 프린터로 나가고, 미리보기도 그 그림이다. 0번 행(맨 위)이 먼저 인쇄된다.
 */
import { HEAD_WIDTH_DOTS, DOTS_PER_MM, packRgba, toRgba } from '../printer/bitmap.js';
import { qrMatrix, QR_QUIET_MODULES } from './qr.js';
import { planSymbol, barcodeTypeLabel } from './barcodeSymbol.js';
import { groupLocations, matchTexts, DEFAULT_MATCH_MARK } from './labelData.js';

export const PAD_X = 10;      // 양 끝 여백 (끝 dot 은 잘 안 찍히는 경우가 있다)
/** 인쇄 폭 범위 (dots). 이보다 좁으면 QR 과 로케이션 한 줄이 들어가지 않는다. */
export const MIN_WIDTH_DOTS = 25 * DOTS_PER_MM;
/** 가장 넓은 헤드(Phomemo M220 · 72mm)까지. 프린터마다의 한도는 인쇄 창이 헤드 폭으로 다시 자른다 */
export const MAX_WIDTH_DOTS = 72 * DOTS_PER_MM;
// 그리는 동안의 폭. renderLabel() 이 시작할 때 정한다 (그리기는 동기라 겹쳐 돌지 않는다).
let W = HEAD_WIDTH_DOTS;
let CW = W - PAD_X * 2;       // 내용 폭
export const PAD_TOP = 14;
export const PAD_BOTTOM = 14;

export const SANS = '"Pretendard","Noto Sans KR","Noto Sans CJK KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
export const MONO = 'ui-monospace,"SF Mono","Roboto Mono",Menlo,Consolas,"DejaVu Sans Mono",monospace';
export const font = (px, family = SANS, weight = 700) => `${weight} ${px}px ${family}`;

/**
 * 폭에 맞춰 줄바꿈. 넘치면 마지막 줄 끝에 …
 * 줄 뒤쪽에 띄어쓰기가 있으면 거기서 끊고(숫자·단어가 쪼개지지 않게), 없으면 글자 단위로 끊는다.
 */
export function wrapText(ctx, text, maxWidth, maxLines) {
  const lines = [];
  let rest = String(text).trim();
  while (rest && lines.length < maxLines) {
    if (ctx.measureText(rest).width <= maxWidth) { lines.push(rest); rest = ''; break; }
    let n = 1;
    while (n < rest.length && ctx.measureText(rest.slice(0, n + 1)).width <= maxWidth) n++;
    const space = rest.lastIndexOf(' ', n);
    if (space > n * 0.5) n = space;
    lines.push(rest.slice(0, n).trimEnd());
    rest = rest.slice(n).trimStart();
  }
  if (rest) {
    let last = lines[maxLines - 1];
    while (last && ctx.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = last + '…';
  }
  return lines;
}

/** 폭을 넘으면 뒤를 잘라 … */
export function fitText(ctx, text, maxWidth) {
  let s = String(text);
  if (ctx.measureText(s).width <= maxWidth) return s;
  while (s && ctx.measureText(s + '…').width > maxWidth) s = s.slice(0, -1);
  return s + '…';
}

/** 글자 단위로 폭에 맞춰 끊는다 (바코드 값 — 단어 경계가 없다) */
export function chunkText(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const ch of String(text)) {
    if (line && ctx.measureText(line + ch).width > maxWidth) { lines.push(line); line = ''; }
    line += ch;
  }
  if (line) lines.push(line);
  return lines;
}

/** 지금 캔버스의 배율 (인쇄 해상도 ÷ 8 dots/mm). 203dpi 면 1, 304dpi 면 1.5 */
export const scaleOf = (ctx) => ctx.getTransform?.().a || 1;

/**
 * QR 무늬. (x, y) 는 첫 모듈 위치 — 둘레 여백은 호출 쪽이 비워 둔다.
 * dots = 한 칸의 크기 (8 dots/mm 기준, 소수일 수 있다). 실제 점으로는 정수가 되게 정해서 넘긴다:
 * 배율을 걸고 그리면 칸마다 굵기가 달라지므로, 여기서는 배율을 풀고 실제 점 좌표로 칠한다.
 */
export function drawQr(ctx, rows, x, y, dots) {
  const s = scaleOf(ctx);
  const d = Math.max(1, Math.round(dots * s));
  const x0 = Math.round(x * s);
  const y0 = Math.round(y * s);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  rows.forEach((row, r) => {
    let run = 0;
    for (let c = 0; c <= row.length; c++) {
      if (row[c] === '1') { run++; continue; }
      if (run > 0) ctx.fillRect(x0 + (c - run) * d, y0 + r * d, run * d, d);
      run = 0;
    }
  });
  ctx.restore();
}

/**
 * 막대 무늬. x 는 첫 모듈 위치. 좌표는 8 dots/mm 기준이고, 실제로는 프린터의 점에 딱 맞춰 칠한다
 * (배율을 걸고 그리면 막대마다 굵기가 달라져 스캐너가 못 읽는다 — moduleDots 는 실제 점으로 정수가 되게 정해져 온다).
 */
export function drawBars(ctx, bits, x, y, moduleDots, height) {
  const s = scaleOf(ctx);
  const d = Math.max(1, Math.round(moduleDots * s));
  const x0 = Math.round(x * s);
  const y0 = Math.round(y * s);
  const h = Math.max(1, Math.round(height * s));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  let run = 0;
  for (let i = 0; i <= bits.length; i++) {
    if (bits[i] === '1') { run++; continue; }
    if (run > 0) ctx.fillRect(x0 + (i - run) * d, y0, run * d, h);
    run = 0;
  }
  ctx.restore();
}

function drawCheckbox(ctx, x, yMid, size = 26) {
  ctx.fillRect(x, yMid - size / 2, size, size);
  ctx.fillStyle = '#fff';
  ctx.fillRect(x + 3, yMid - size / 2 + 3, size - 6, size - 6);
  ctx.fillStyle = '#000';
}

function dashedRule(ctx, y) {
  for (let x = PAD_X; x < W - PAD_X; x += 12) ctx.fillRect(x, y, 6, 2);
}

/** 모듈 굵기: 한 변이 limit dots 를 넘지 않는 선에서 가장 굵게 (min~max dots) */
const qrDots = (moduleCount, limit, min, max) => Math.max(min, Math.min(max, Math.floor(limit / moduleCount)));

// ── 머리줄: [재고조사] ………… 신고시각 신고자 / 토트번호 / 토트 바코드(CODE 93) / 가로줄 ──
function paintHeader(ctx, data, y, toteBars) {
  const mid = y + 18;
  let left = PAD_X;
  if (data.kind) {
    ctx.font = font(24);
    const w = Math.ceil(ctx.measureText(data.kind).width) + 20;
    ctx.fillRect(PAD_X, y, w, 36);
    ctx.fillStyle = '#fff';
    ctx.fillText(data.kind, PAD_X + 10, mid + 1);
    ctx.fillStyle = '#000';
    left += w + 10;
  }
  const meta = [data.date, data.by].filter(Boolean).join(' ');
  ctx.font = font(22, SANS, 500);
  if (ctx.measureText(meta).width <= W - PAD_X - left) {
    ctx.textAlign = 'right';
    ctx.fillText(meta, W - PAD_X, mid + 1);
    ctx.textAlign = 'left';
    y += 46;
  } else {
    // 폭이 좁아 딱지 옆에 안 들어가면 아랫줄로 내린다
    y += 46;
    ctx.fillText(fitText(ctx, meta, CW), PAD_X, y + 12);
    y += 34;
  }

  if (data.toteId) {
    ctx.font = font(28, MONO, 700);
    ctx.fillText(fitText(ctx, data.toteId, CW), PAD_X, y + 16);
    y += 40;
    if (toteBars) {
      drawBars(ctx, toteBars.bits, (W - toteBars.widthDots) / 2, y, toteBars.moduleDots, toteBars.heightDots);
      y += toteBars.heightDots + 12;
    }
  }
  ctx.fillRect(PAD_X, y, CW, 2);   // 머리줄과 상품 사이
  return y + 12;
}

/**
 * 상품: 상품명, 바코드 값 한 줄, 그 아래 왼쪽에 QR · 오른쪽에 수량
 *
 *   뽀로로 배변 팬티 2P
 *   8801234567890
 *   ▓▓▓▓▓  2개
 *   ▓▓▓▓▓  부족          (초과 항목이면 '5개 / 남음', 구분 없는 재고조사는 '12개' 한 줄)
 *
 * bars = 막대 바코드로 찍을 때의 무늬 (planSymbol 결과). 이때는 막대가 폭을 다 쓰므로 수량은 그 아래 한 줄로:
 *   8801234567890
 *   ▌▌▐▌▌▐▐▌▌▐▌▌▐
 *   2개 부족
 */
function paintProduct(ctx, product, y, bars) {
  if (product.name) {
    ctx.font = font(32);
    for (const line of wrapText(ctx, product.name, CW, 3)) {
      ctx.fillText(line, PAD_X, y + 20);
      y += 40;
    }
  }

  // 바코드 값: 끊지 않고 한 줄로. 길면 글자를 줄여서 맞춘다 (나눠 적으면 헷갈린다).
  if (product.barcode) {
    let px = 34;
    for (;;) {
      ctx.font = font(px, MONO, 700);
      if (ctx.measureText(product.barcode).width <= CW || px <= 20) break;
      px -= 2;
    }
    // 가장 작은 글자로도 안 들어가는 긴 값(30자 남짓 이상)만 어쩔 수 없이 줄을 넘긴다
    for (const line of chunkText(ctx, product.barcode, CW)) {
      ctx.fillText(line, PAD_X, y + 18);
      y += px + 8;
    }
  }

  if (bars) {
    y += 4;
    drawBars(ctx, bars.bits, (W - bars.widthDots) / 2, y, bars.moduleDots, bars.heightDots);
    y += bars.heightDots + 8;
    if (product.qtyText) {
      ctx.font = font(36);
      ctx.fillText(fitText(ctx, product.qtyText, CW), PAD_X, y + 20);
      y += 44;
    }
    return y + 4;
  }

  const rows = qrMatrix(product.barcode);
  // 한 칸은 실제 점의 정수배로 정한다 (0.375~0.875mm) → dots 는 8 dots/mm 기준이라 소수일 수 있다
  const s = scaleOf(ctx);
  const dots = rows ? qrDots(rows.length, Math.min(156, Math.floor(W * 0.41)) * s, Math.ceil(3 * s), Math.floor(7 * s)) / s : 0;
  const size = rows ? rows.length * dots : 0;
  const quiet = QR_QUIET_MODULES * dots;
  const top = y + (rows ? Math.max(8, quiet - 8) : 6);   // 윗줄의 아래 여백이 이미 8 dots 쯤 있다
  if (rows) drawQr(ctx, rows, quiet, top, dots);

  // 오른쪽 칸: 수량. '2개 부족' 은 '2개' / '부족' 두 줄로 나눠 적는다 (QR 높이 가운데에 맞춘다)
  // 폭이 좁아 QR 옆에 자리가 없으면 수량은 QR 아래로 내린다
  const beside = rows && W - PAD_X - (quiet + size + quiet) >= 96;
  const tx = beside ? quiet + size + quiet : PAD_X;
  const tw = W - PAD_X - tx;
  let bottom = rows ? top + size + quiet : top;
  if (product.qtyText && rows && !beside) {
    ctx.font = font(34);
    ctx.fillText(fitText(ctx, product.qtyText, CW), PAD_X, bottom + 18);
    bottom += 44;
  } else if (product.qtyText) {
    const lines = product.qtyText.split(' ').filter(Boolean);
    let px = 40;
    for (;;) {
      ctx.font = font(px);
      if (lines.every(line => ctx.measureText(line).width <= tw) || px <= 24) break;
      px -= 2;
    }
    const lineH = px + 12;
    const blockH = lineH * lines.length;
    let ty = rows ? top + (size - blockH) / 2 : top + 4;
    for (const line of lines) {
      ctx.fillText(fitText(ctx, line, tw), tx, Math.round(ty + lineH / 2) + 1);
      ty += lineH;
    }
    if (!rows) bottom = Math.ceil(ty) + 4;
  }

  return bottom + 4;
}

/**
 * 로케이션 목록 — 한 줄로 끊김 없이 내려간다.
 * 앞 단계가 같으면 비우고 바뀐 단계부터만 적는다. 베이(43 → 44)나 그 앞 단계가 바뀌는 자리에는 점선을 긋는다.
 *   32A10 43 501 □
 *            502 □
 *         44 301 □
 * 찾는 상품이 진열된 칸은 markStyle 대로 표시한다: 수량('4개') · 점(●) · 셀 번호 반전 · 표시 안 함.
 */
function paintLocations(ctx, data, y, markStyle) {
  // 뺀 곳이 있으면 라벨에도 적는다 — 받은 사람이 이게 전부인 줄 알지 않게
  const title = data.excludedLocations > 0
    ? `로케이션 ${data.locations.length}곳 (${data.excludedLocations}곳 제외)`
    : data.onlyUnchecked && data.totalLocations !== data.uncheckedLocations
    ? `로케이션 미확인 ${data.uncheckedLocations}/${data.totalLocations}`
    : `로케이션 ${data.locations.length}곳`;
  ctx.font = font(24);
  ctx.fillText(title, PAD_X, y + 16);
  ctx.fillRect(PAD_X, y + 34, CW, 2);
  y += 46;

  const rows = groupLocations(data.locations.map(l => l.code));
  const BOX = 26, ZONE_GAP = 14, ROW_H = 44;
  const textX = PAD_X;
  const textMax = W - PAD_X - BOX - 12 - textX;

  // 칸 위치 (글자 수) — 고정폭이라 글자 수로 줄을 맞춘다.
  // 라인+번호는 붙여 쓴다(42C7 · 42MD11). 라인 글자 수가 달라도 코드 안에 빈칸이 생기지 않게.
  let areaLen = 0, zoneLen = 0, bayLen = 0, cellLen = 0;
  for (const r of rows) {
    if (!r.parts) continue;
    areaLen = Math.max(areaLen, r.parts[0].length);
    zoneLen = Math.max(zoneLen, r.parts[1].length + r.parts[2].length);
    bayLen  = Math.max(bayLen, r.parts[3].length);
    cellLen = Math.max(cellLen, r.parts[4].length);
  }
  const bayAt  = areaLen + zoneLen + 1;
  const cellAt = bayAt + bayLen + 1;
  const colOf = (r, i) => [0, areaLen, areaLen + r.parts[1].length, bayAt, cellAt][i];

  // 수량(점)을 적을 칸이 있으면 그 자리를 남겨 두고 로케이션 글자를 맞춘다
  const matches = markStyle === 'none' ? [] : data.locations.map(l => l.match).filter(Boolean);
  let markRoom = 0;
  if (markStyle === 'dot' && matches.length > 0) markRoom = 14 + 10;
  if (markStyle === 'qty') {
    ctx.font = font(20, SANS, 600);
    for (const m of matches) markRoom = Math.max(markRoom, Math.ceil(ctx.measureText(matchTexts(m, data.products.length)[0]).width) + 10);
  }

  // 글자 크기: 34px 에서 시작해 칸에 들어갈 때까지 줄인다
  let px = 34;
  let charW = 0;
  for (;;) {
    ctx.font = font(px, MONO, 700);
    charW = ctx.measureText('0').width;
    if ((cellAt + cellLen) * charW <= textMax - markRoom || px <= 18) break;
    px -= 2;
  }

  /**
   * 체크박스 왼쪽의 빈 자리에 수량이나 점을 놓는다. left = 로케이션 글자가 끝난 x.
   * 자리가 없으면(아주 좁은 용지) 겹쳐 찍지 않고 false 를 돌려준다.
   */
  const paintMark = (match, left, mid) => {
    const right = W - PAD_X - BOX - 12;
    const room = right - left - 8;
    if (markStyle === 'dot') {
      if (room < 14) return false;
      ctx.beginPath();
      ctx.arc(right - 7, mid, 7, 0, Math.PI * 2);
      ctx.fill();
      return true;
    }
    // 들어가는 것 중 자세한 것부터, 같은 글자면 큰 것부터
    for (const text of matchTexts(match, data.products.length)) {
      for (const size of [26, 24, 22, 20, 18]) {
        ctx.font = font(size, SANS, 600);
        if (ctx.measureText(text).width > room) continue;
        ctx.textAlign = 'right';
        ctx.fillText(text, right, mid + 1);
        ctx.textAlign = 'left';
        return true;
      }
    }
    return false;
  };

  rows.forEach((r, n) => {
    const match = markStyle === 'none' ? null : data.locations[n].match;
    if (n > 0 && r.from <= 3) { dashedRule(ctx, y + ZONE_GAP / 2 - 1); y += ZONE_GAP; }   // 베이까지 같으면(셀만 다르면) 붙여 쓴다
    const mid = y + ROW_H / 2;
    ctx.font = font(px, MONO, 700);
    if (!r.parts) {
      // 형식 밖의 코드는 칸이 없어서 뒤집을 셀 번호도 없다 → 점·수량으로 표시하고 그만큼 자리를 비워 둔다
      const text = fitText(ctx, r.code.replace(/^66-/, ''), textMax - (match ? Math.max(markRoom, 60) : 0));
      ctx.fillText(text, textX, mid);
      if (match) paintMark(match, textX + ctx.measureText(text).width, mid);
    } else {
      const last = r.parts.length - 1;
      for (let i = r.from; i < last; i++) ctx.fillText(r.parts[i], textX + colOf(r, i) * charW, mid);
      const cellX = textX + cellAt * charW;
      const cellW = r.parts[last].length * charW;
      // 수량·점을 놓을 자리가 없으면 셀 번호를 뒤집어서라도 표시는 남긴다
      if (match && (markStyle === 'invert' || !paintMark(match, cellX + cellW, mid))) {
        ctx.fillRect(cellX - 5, mid - px / 2 - 2, cellW + 10, px + 4);
        ctx.fillStyle = '#fff';
      }
      ctx.font = font(px, MONO, 700);
      ctx.fillText(r.parts[last], cellX, mid);
      ctx.fillStyle = '#000';
    }
    drawCheckbox(ctx, W - PAD_X - BOX, mid, BOX);
    y += ROW_H;
  });
  return y;
}

/** 라벨 전체를 그리고 끝난 y 를 돌려준다 (높이 재기와 실제 그리기에 같이 쓴다) */
function paint(ctx, data, markStyle, bars = [], toteBars = null) {
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  let y = paintHeader(ctx, data, PAD_TOP, toteBars);
  if (data.products.length > 0) {
    ctx.font = font(24);
    ctx.fillText(data.products.length > 1 ? `확인 상품 ${data.products.length}종` : '확인 상품', PAD_X, y + 14);
    y += 38;
  }
  data.products.forEach((p, i) => {
    if (i > 0) { dashedRule(ctx, y + 4); y += 16; }
    y = paintProduct(ctx, p, y, bars[i]);
  });
  // 상품과 로케이션 사이: 두 줄 (가장 크게 나뉘는 자리)
  ctx.fillRect(PAD_X, y + 4, CW, 2);
  ctx.fillRect(PAD_X, y + 10, CW, 2);
  y = paintLocations(ctx, data, y + 26, markStyle);
  return Math.ceil(y + PAD_BOTTOM);
}

/** 라벨에 넣는 막대 바코드의 높이 (dots) = 4mm. 라벨이 길어지지 않게 낮게 둔다 — 더 낮추면 스캐너를 조금만 기울여도 못 읽는다 */
const LABEL_BAR_HEIGHT = 32;

/**
 * 토트 바코드의 높이 (dots) = 2mm. 상품 바코드보다 눈에 덜 띄게 그 절반으로 둔다 (사용자 결정).
 * 손 스캐너용 권장 최소(5mm)보다 낮아서 스캐너를 막대와 나란히 맞춰야 읽힌다.
 */
const TOTE_BAR_HEIGHT = LABEL_BAR_HEIGHT / 2;

/**
 * 토트번호의 CODE 93 무늬. 토트번호는 길어서 CODE 128 로는 48mm 에 0.125mm(203dpi) 로 가늘게 찍히는데,
 * 93 은 0.25mm 로 들어간다. 대신 좌우 여백이 좁다(0.25~1.4mm) — 57mm 용지면 종이 가장자리가 여백 노릇을 한다.
 * 이 폭에 안 들어가면 bars 가 null 이고 번호만 찍는다.
 * @returns {{ bars: object|null, warning?: string }}
 */
export function planToteBars(toteId, widthDots, dotsPerMm = DOTS_PER_MM) {
  const plan = planSymbol(toteId, 'code93', widthDots, { barHeightDots: TOTE_BAR_HEIGHT, dotsPerMm });
  if (!plan) return { bars: null };
  if (plan.error) return { bars: null, warning: '토트 바코드는 이 폭에 들어가지 않아 번호만 찍습니다.' };
  // 프린터의 점 하나가 막대 하나면 조금만 번지거나 빠져도 못 읽는다
  if (plan.moduleDeviceDots === 1) {
    return { bars: plan, warning: `토트 바코드의 막대가 ${1 / dotsPerMm}mm 로 가늘어 스캐너에 따라 안 읽힐 수 있습니다.` };
  }
  return { bars: plan };
}

/**
 * 상품마다 막대 무늬를 정한다. 막대로 못 찍는 값(한글이 섞였거나 이 폭에 안 들어감)은 null → QR 로 찍는다.
 * @returns {{ bars: (object|null)[], warning?: string }}
 */
export function planProductBars(products, type, widthDots, dotsPerMm = DOTS_PER_MM) {
  if (type === 'qr') return { bars: products.map(() => null) };
  const plans = products.map(p => planSymbol(p.barcode, type, widthDots, { barHeightDots: LABEL_BAR_HEIGHT, dotsPerMm }));
  const tail = (p) => `…${p.barcode.slice(-3)}`;
  const failed = products.filter((_, i) => plans[i]?.error);
  const warned = products.map((p, i) => ({ p, text: plans[i]?.warning })).filter(x => x.text);
  const notes = [];
  if (failed.length > 0) notes.push(`${failed.map(tail).join(', ')} 는 ${barcodeTypeLabel(type)} 로 이 폭에 찍을 수 없어 QR 로 찍습니다.`);
  if (warned.length > 0) notes.push(products.length > 1 ? `${warned.map(x => tail(x.p)).join(', ')}: ${warned[0].text}` : warned[0].text);
  return { bars: plans.map(p => (p && !p.error ? p : null)), ...(notes.length > 0 ? { warning: notes.join(' ') } : {}) };
}

/**
 * 라벨 한 장을 그린다.
 *
 * @param {object} data  buildLabelData() 결과
 * @param {object} opts
 * @param {number} opts.widthDots  인쇄 폭 (8 dots/mm 기준). 기본 384 = 48mm. 범위를 벗어나면 맞춰 자른다.
 * @param {number} opts.dotsPerMm  프린터 해상도. 기본 8 (203dpi). 12 (304dpi) 면 그림이 1.5배 촘촘해진다
 * @param {string} opts.matchMark  찾는 상품이 진열된 칸의 표시 방식 (labelData.js 의 MATCH_MARKS)
 * @param {string} opts.symbol     상품 바코드의 종류 'qr' | 'code128' | 'code93'
 * @returns {{ bitmap, lengthMm, widthMm, warning? }}  bitmap = 1비트 그림 (폭 = widthDots × dotsPerMm ÷ 8)
 */
export function renderLabel(data, { widthDots = HEAD_WIDTH_DOTS, dotsPerMm = DOTS_PER_MM, matchMark = DEFAULT_MATCH_MARK, symbol = 'qr' } = {}) {
  W = clampWidthDots(widthDots);
  CW = W - PAD_X * 2;
  const { bars, warning: productWarning } = planProductBars(data.products, symbol, W, dotsPerMm);
  const tote = planToteBars(data.toteId, W, dotsPerMm);
  const out = rasterize(W, (ctx) => paint(ctx, data, matchMark, bars, tote.bars), dotsPerMm / DOTS_PER_MM);
  const warning = [tote.warning, productWarning].filter(Boolean).join(' ');
  return warning ? { ...out, warning } : out;
}

/** 인쇄 폭을 허용 범위(25~72mm)로 맞춘다 */
export function clampWidthDots(widthDots) {
  return Math.max(MIN_WIDTH_DOTS, Math.min(MAX_WIDTH_DOTS, Math.round(Number(widthDots) || HEAD_WIDTH_DOTS)));
}

/**
 * 그리기 함수가 쓰는 높이를 잰다: 작은 캔버스에 한 번 그려 본다 (밖으로 나간 부분은 버려진다).
 * @param {number} width              폭 (8 dots/mm 기준)
 * @param {(ctx) => number} paintFn   그리고 끝난 y(= 높이, 8 dots/mm 기준)를 돌려준다
 * @param {number} [scale]            인쇄 해상도 ÷ 8 dots/mm — 실제 그릴 때와 같은 배율로 재야 줄바꿈이 같다
 */
export function measureHeight(width, paintFn, scale = 1) {
  const probe = document.createElement('canvas');
  probe.width = Math.round(width * scale);
  probe.height = 8;
  const ctx = probe.getContext('2d');
  ctx.scale(scale, scale);
  return paintFn(ctx);
}

/**
 * 정해진 크기의 흰 바탕에 그려 1비트 그림으로 만든다.
 * 크기와 그리기 좌표는 8 dots/mm 기준, 나오는 그림은 scale 배 촘촘하다 (scale = 인쇄 해상도 ÷ 8 dots/mm).
 * @returns {{ bitmap, lengthMm, widthMm }}
 */
export function rasterizeFixed(width, height, paintFn, scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  paintFn(ctx);

  const bitmap = packRgba(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  const dotsPerMm = DOTS_PER_MM * scale;
  return { bitmap, lengthMm: canvas.height / dotsPerMm, widthMm: canvas.width / dotsPerMm };
}

/**
 * 그리기 함수 → 1비트 그림. 길이는 내용만큼 (연속 용지).
 * @param {number} width                    폭 (8 dots/mm 기준)
 * @param {(ctx) => number} paintFn         그리고 끝난 y(= 높이)를 돌려준다. 두 번 불린다
 * @param {number} [scale]                  인쇄 해상도 ÷ 8 dots/mm
 * @returns {{ bitmap, lengthMm, widthMm }}
 */
export function rasterize(width, paintFn, scale = 1) {
  return rasterizeFixed(width, measureHeight(width, paintFn, scale), paintFn, scale);
}

/** 1비트 그림을 캔버스에 그린다 (미리보기 · 이미지 저장) */
export function paintBitmap(canvas, bm) {
  canvas.width = bm.widthDots;
  canvas.height = bm.heightDots;
  const rgba = toRgba(bm);
  canvas.getContext('2d').putImageData(new ImageData(rgba, bm.widthDots, bm.heightDots), 0, 0);
  return canvas;
}
