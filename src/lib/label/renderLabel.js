/**
 * 라벨 그리기 (브라우저 캔버스).
 *
 * 라벨은 용지 길이 방향으로 눕혀 그린다:
 *   세로 = 헤드 폭 384 dots (48mm, 고정) · 가로 = 내용에 따라 늘어남 (연속 용지)
 *
 * 눕히는 이유: 로케이션 코드·영문 바코드는 CODE128 로 48mm 에 가로로 안 들어간다.
 *   66-42C7-62-201 은 막대 2 dots 로도 52mm. 용지 길이 방향이면 길이 제한이 없다.
 *
 * 한글은 브라우저가 그리므로 프린터 폰트 문제가 없다. 그린 뒤 흑/백으로 가르고(1비트)
 * 90° 돌린 것이 프린터로 나가는 그림이다. 미리보기도 그 1비트 결과를 그대로 보여준다.
 */
import { HEAD_WIDTH_DOTS, DOTS_PER_MM, packRgba, rotateCW, toRgba } from '../printer/bitmap.js';
import { code128Modules, MODULE_DOTS, QUIET_MODULES } from './code128.js';
import { groupLocations } from './labelData.js';

const H = HEAD_WIDTH_DOTS;
const PAD_X = 16;         // 라벨 앞뒤 여백
const PAD_Y = 10;         // 헤드 양 끝 여백 (끝 dot 은 잘 안 찍히는 경우가 있다)
const SECTION_GAP = 40;   // 구획 사이 (가운데에 점선)
const MIN_PRODUCT_W = 440;

const SANS = '"Pretendard","Noto Sans KR","Noto Sans CJK KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
const MONO = 'ui-monospace,"SF Mono","Roboto Mono",Menlo,Consolas,"DejaVu Sans Mono",monospace';
const font = (px, family = SANS, weight = 700) => `${weight} ${px}px ${family}`;

/**
 * 폭에 맞춰 줄바꿈. 넘치면 마지막 줄 끝에 …
 * 줄 뒤쪽에 띄어쓰기가 있으면 거기서 끊고(숫자·단어가 쪼개지지 않게), 없으면 글자 단위로 끊는다.
 */
function wrapText(ctx, text, maxWidth, maxLines) {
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
function fitText(ctx, text, maxWidth) {
  let s = String(text);
  if (ctx.measureText(s).width <= maxWidth) return s;
  while (s && ctx.measureText(s + '…').width > maxWidth) s = s.slice(0, -1);
  return s + '…';
}

/** 바코드 막대. x 는 여백(quiet zone)을 뺀 첫 막대 위치 */
function drawBars(ctx, modules, x, y, height) {
  ctx.fillStyle = '#000';
  let run = 0;
  for (let i = 0; i <= modules.length; i++) {
    if (modules[i] === '1') { run++; continue; }
    if (run > 0) ctx.fillRect(x + (i - run) * MODULE_DOTS, y, run * MODULE_DOTS, height);
    run = 0;
  }
}

function drawCheckbox(ctx, x, yMid, size = 24) {
  ctx.fillStyle = '#000';
  ctx.fillRect(x, yMid - size / 2, size, size);
  ctx.fillStyle = '#fff';
  ctx.fillRect(x + 3, yMid - size / 2 + 3, size - 6, size - 6);
  ctx.fillStyle = '#000';
}

// ── 상품 구획: 머리줄 · 상품명 · 바코드 · 바코드 글자 · 수량 ──
function productSection(ctx, data, product, index) {
  const modules = product?.barcode ? code128Modules(product.barcode) : null;
  const barsW   = modules ? modules.length * MODULE_DOTS : 0;
  const quiet   = QUIET_MODULES * MODULE_DOTS;
  const width   = Math.max(barsW + quiet * 2, MIN_PRODUCT_W);

  const draw = (x0) => {
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let y = PAD_Y;

    // 머리줄: [재고조사] 토트번호 ………… 12.13 07:17 등록자
    const headMid = y + 17;
    let hx = x0;
    const badge = index === 0 ? data.kind : `${index + 1}/${data.products.length}`;
    if (badge) {
      ctx.font = font(24);
      const w = Math.ceil(ctx.measureText(badge).width) + 20;
      ctx.fillStyle = '#000';
      ctx.fillRect(hx, y, w, 34);
      ctx.fillStyle = '#fff';
      ctx.fillText(badge, hx + 10, headMid + 1);
      ctx.fillStyle = '#000';
      hx += w + 10;
    }
    if (index === 0) {
      const meta = [data.date, data.by].filter(Boolean).join(' ');
      ctx.font = font(22, SANS, 500);
      const metaW = Math.min(ctx.measureText(meta).width, width - (hx - x0));
      if (data.toteId) {
        ctx.font = font(24, MONO, 700);
        ctx.fillText(fitText(ctx, data.toteId, width - (hx - x0) - metaW - 12), hx, headMid + 1);
      }
      ctx.font = font(22, SANS, 500);
      ctx.textAlign = 'right';
      ctx.fillText(fitText(ctx, meta, width - (hx - x0)), x0 + width, headMid + 1);
      ctx.textAlign = 'left';
    }
    y += 42;

    // 상품명 (최대 2줄)
    if (product?.name) {
      ctx.font = font(32);
      for (const line of wrapText(ctx, product.name, width, 2)) {
        ctx.fillText(line, x0, y + 19);
        y += 38;
      }
      y += 4;
    }

    // 맨 아래 줄: 전산 12개 · 실사 ______
    const qtyMid = H - PAD_Y - 18;
    ctx.font = font(28);
    let qx = x0;
    if (product?.qty != null) {
      const t = `전산 ${product.qty}개`;
      ctx.fillText(t, qx, qtyMid);
      qx += ctx.measureText(t).width + 28;
    }
    ctx.fillText('실사', qx, qtyMid);
    qx += ctx.measureText('실사').width + 10;
    ctx.fillRect(qx, qtyMid + 13, Math.min(150, x0 + width - qx), 2);

    if (!product?.barcode) return;

    // 바코드 글자: 끝 3자리를 크게 (화면과 같은 규칙 — 끝자리로 대조한다)
    const textMid = qtyMid - 40;
    const code = product.barcode;
    const headTxt = code.slice(0, -3);
    const tailTxt = code.slice(-3);
    ctx.font = font(26, MONO, 500);
    const headW = ctx.measureText(headTxt).width;
    ctx.font = font(34, MONO, 700);
    const tailW = ctx.measureText(tailTxt).width;
    let tx = x0 + Math.max(0, Math.round((width - headW - tailW) / 2));
    ctx.font = font(26, MONO, 500);
    ctx.fillText(headTxt, tx, textMid + 2);
    ctx.font = font(34, MONO, 700);
    ctx.fillText(tailTxt, tx + headW, textMid);

    // 바코드: 상품명과 글자 사이 남는 높이를 전부 쓴다
    const top = y + 2;
    const height = textMid - 22 - top;
    if (modules && height >= 40) {
      drawBars(ctx, modules, x0 + Math.round((width - barsW) / 2), top, height);
    } else if (!modules) {
      ctx.font = font(22, SANS, 500);
      ctx.fillText('(바코드로 만들 수 없는 값)', x0, top + 20);
    }
  };

  return { width, draw };
}

// ── 로케이션 구획 ──
const LOC_HEAD_H = 40;

/**
 * 글자 모드: 앞 단계가 같으면 비우고 바뀐 단계부터만 적는다.
 *   32A10 43 501 □
 *            502 □
 *         44 301 □
 */
function locationTextSection(ctx, data) {
  const rows = groupLocations(data.locations.map(l => l.code));
  ctx.font = font(30, MONO, 700);
  const charW = ctx.measureText('0').width;

  // 칸 위치 (글자 수) — 고정폭이라 글자 수로 줄을 맞춘다.
  // 라인+번호는 붙여 쓴다(42C7 · 42MD11). 라인 글자 수가 달라도 코드 안에 빈칸이 생기지 않게.
  const len = [0, 0, 0, 0, 0];   // [구역, 라인+번호, -, 베이, 셀]
  for (const r of rows) {
    if (!r.parts) continue;
    const [area, line, num, bay, cell] = r.parts;
    len[0] = Math.max(len[0], area.length);
    len[1] = Math.max(len[1], line.length + num.length);
    len[3] = Math.max(len[3], bay.length);
    len[4] = Math.max(len[4], cell.length);
  }
  const bayAt  = len[0] + len[1] + 1;
  const cellAt = bayAt + len[3] + 1;
  const col = [0, len[0], 0, bayAt, cellAt];
  const colOf = (r, i) => (i === 2 ? len[0] + r.parts[1].length : col[i]);
  let textW = (cellAt + len[4]) * charW;
  for (const r of rows) {
    if (!r.parts) textW = Math.max(textW, ctx.measureText(r.code.replace(/^66-/, '')).width);
  }
  const BOX = 24, COL_GAP = 30, ROW_H = 38, ZONE_GAP = 10;
  const colW = Math.ceil(textW) + 12 + BOX;
  const bottom = H - PAD_Y;

  // 단 나누기. 새 단의 첫 줄은 앞 단을 안 보고도 읽히도록 전부 적는다.
  const placed = [];
  let c = 0;
  let y = PAD_Y + LOC_HEAD_H;
  for (const r of rows) {
    let from = r.from;
    let gap = placed.length > 0 && from <= 2 ? ZONE_GAP : 0;   // 존이 바뀌면 한 칸 띄운다
    if (y + gap + ROW_H > bottom) { c++; y = PAD_Y + LOC_HEAD_H; from = 0; gap = 0; }
    if (y === PAD_Y + LOC_HEAD_H) { from = 0; gap = 0; }
    y += gap;
    placed.push({ ...r, from, c, y });
    y += ROW_H;
  }
  const cols = c + 1;

  return locationFrame(ctx, data, cols * colW + (cols - 1) * COL_GAP, (x0) => {
    for (const r of placed) {
      const x = x0 + r.c * (colW + COL_GAP);
      const mid = r.y + ROW_H / 2;
      ctx.font = font(30, MONO, 700);
      if (!r.parts) {
        ctx.fillText(r.code.replace(/^66-/, ''), x, mid);
      } else {
        for (let i = r.from; i < r.parts.length; i++) ctx.fillText(r.parts[i], x + colOf(r, i) * charW, mid);
      }
      drawCheckbox(ctx, x + colW - BOX, mid, BOX);
    }
  });
}

/** 바코드 모드: 로케이션마다 바코드 + 코드. 한 단에 4개 */
function locationBarcodeSection(ctx, data) {
  const rows = groupLocations(data.locations.map(l => l.code)).map(r => ({
    ...r,
    modules: code128Modules(r.code),
    short: r.code.replace(/^66-/, ''),
  }));
  const quiet = QUIET_MODULES * MODULE_DOTS;
  const BAR_H = 44, ROW_H = 80, PER_COL = 4, COL_GAP = 24, BOX = 22;
  const colW = Math.max(300, ...rows.map(r => (r.modules ? r.modules.length * MODULE_DOTS + quiet * 2 : 0)));
  const cols = Math.max(1, Math.ceil(rows.length / PER_COL));

  return locationFrame(ctx, data, cols * colW + (cols - 1) * COL_GAP, (x0) => {
    rows.forEach((r, i) => {
      const x = x0 + Math.floor(i / PER_COL) * (colW + COL_GAP);
      const y = PAD_Y + LOC_HEAD_H + (i % PER_COL) * ROW_H;
      if (r.modules) drawBars(ctx, r.modules, x + quiet, y, BAR_H);
      // 코드: 앞 줄과 같은 앞부분은 가늘게, 바뀐 부분부터 굵게
      const mid = y + BAR_H + 17;
      const from = i % PER_COL === 0 ? 0 : r.from;
      let tx = x + quiet;
      const seg = (text, bold) => {
        ctx.font = font(26, MONO, bold ? 700 : 400);
        ctx.fillText(text, tx, mid);
        tx += ctx.measureText(text).width;
      };
      if (!r.parts) seg(r.short, true);
      else {
        const [area, line, num, bay, cell] = r.parts;
        const pieces = [area, line, num, `-${bay}`, `-${cell}`];
        pieces.forEach((p, k) => seg(p, k >= from));
      }
      drawCheckbox(ctx, tx + 12, mid, BOX);
    });
  });
}

/** 로케이션 구획 공통: 제목줄 + 본문 */
function locationFrame(ctx, data, bodyWidth, drawBody) {
  const title = data.onlyUnchecked && data.totalLocations !== data.uncheckedLocations
    ? `로케이션 미확인 ${data.uncheckedLocations}/${data.totalLocations}`
    : `로케이션 ${data.locations.length}곳`;
  ctx.font = font(24);
  const titleW = Math.ceil(ctx.measureText(title).width);
  const empty = data.locations.length === 0;
  const width = Math.max(titleW, empty ? 0 : bodyWidth);

  const draw = (x0) => {
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#000';
    ctx.font = font(24);
    ctx.fillText(title, x0, PAD_Y + 17);
    ctx.fillRect(x0, PAD_Y + 34, width, 2);
    if (!empty) drawBody(x0);
  };
  return { width, draw };
}

/**
 * 라벨 한 장을 그린다.
 *
 * @param {object} data  buildLabelData() 결과
 * @param {object} opts
 * @param {boolean} opts.locationBarcodes  로케이션마다 바코드를 넣는다 (라벨이 길어진다)
 * @returns {{ bitmap, flat, lengthMm }}
 *   bitmap  프린터로 보낼 1비트 그림 (폭 384 dots, 0번 행이 먼저 인쇄됨)
 *   flat    눕힌 상태의 같은 그림 — 미리보기용
 */
export function renderLabel(data, { locationBarcodes = false } = {}) {
  const probe = document.createElement('canvas').getContext('2d');

  const products = data.products.length > 0 ? data.products : [null];
  const sections = products.map((p, i) => productSection(probe, data, p, i));
  sections.push(locationBarcodes ? locationBarcodeSection(probe, data) : locationTextSection(probe, data));

  const width = Math.ceil(PAD_X * 2 + sections.reduce((n, s) => n + s.width, 0) + SECTION_GAP * (sections.length - 1));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, H);
  ctx.fillStyle = '#000';

  let x = PAD_X;
  sections.forEach((s, i) => {
    if (i > 0) {
      // 구획 사이 점선
      const lx = Math.round(x - SECTION_GAP / 2);
      for (let y = PAD_Y; y < H - PAD_Y; y += 12) ctx.fillRect(lx, y, 2, 6);
    }
    // 구획마다 같은 ctx 로 다시 그린다 (측정용 probe 와 글꼴 설정이 같아야 줄이 맞는다)
    const real = i < products.length
      ? productSection(ctx, data, products[i], i)
      : (locationBarcodes ? locationBarcodeSection(ctx, data) : locationTextSection(ctx, data));
    real.draw(x);
    x += s.width + SECTION_GAP;
  });

  const img = ctx.getImageData(0, 0, width, H);
  const flat = packRgba(img.data, width, H);
  return { bitmap: rotateCW(flat), flat, lengthMm: width / DOTS_PER_MM };
}

/** 1비트 그림을 캔버스에 그린다 (미리보기 · 이미지 저장) */
export function paintBitmap(canvas, bm) {
  canvas.width = bm.widthDots;
  canvas.height = bm.heightDots;
  const rgba = toRgba(bm);
  canvas.getContext('2d').putImageData(new ImageData(rgba, bm.widthDots, bm.heightDots), 0, 0);
  return canvas;
}
