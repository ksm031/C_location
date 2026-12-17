/**
 * 바코드 라벨 그리기 (브라우저 캔버스) — 바코드 인쇄 탭.
 *
 *        상품명
 *      바코드 값(글자)
 *      ▌▌▌ 바코드 ▌▌▌
 *         설명
 *
 * 모두 가운데 정렬. 비워 둔 칸은 그 줄 없이 위아래가 붙는다.
 * 가로 = 인쇄 폭, 세로 = 내용만큼 (연속 용지).
 */
import {
  PAD_X, PAD_TOP, PAD_BOTTOM, SANS, MONO, font,
  wrapText, chunkText, drawQr, rasterize, clampWidthDots,
} from './renderLabel.js';
import { planSymbol } from './barcodeSymbol.js';

const NAME_PX = 32;
const NAME_LINE = 40;
const NAME_MAX_LINES = 3;
const TEXT_MAX_PX = 30;       // 바코드 값: 한 줄에 들어가는 가장 큰 크기로
const TEXT_MIN_PX = 18;
const DESC_PX = 24;
const DESC_LINE = 30;
const DESC_MAX_LINES = 8;
const GAP = 10;               // 줄 묶음 사이

/** 입력값 다듬기: 앞뒤 공백 제거 (스캐너가 붙이는 줄바꿈 포함) */
export function normalizeSpec({ name = '', barcode = '', type = 'code128', description = '' } = {}) {
  return {
    name: String(name).trim(),
    barcode: String(barcode).trim(),
    type,
    description: String(description).split('\n').map(l => l.trim()).filter(Boolean).join('\n'),
  };
}

/** 인쇄할 내용이 하나라도 있는지 */
export function hasContent(spec) {
  const s = normalizeSpec(spec);
  return Boolean(s.name || s.barcode || s.description);
}

/** 막대 무늬. x 는 첫 모듈 위치 */
function drawBars(ctx, bits, x, y, moduleDots, height) {
  let run = 0;
  for (let i = 0; i <= bits.length; i++) {
    if (bits[i] === '1') { run++; continue; }
    if (run > 0) ctx.fillRect(x + (i - run) * moduleDots, y, run * moduleDots, height);
    run = 0;
  }
}

/** 라벨 전체를 그리고 끝난 y 를 돌려준다 (높이 재기와 실제 그리기에 같이 쓴다) */
function paint(ctx, spec, symbol, W) {
  const CW = W - PAD_X * 2;
  const cx = W / 2;
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  let y = PAD_TOP;
  let first = true;
  let after = 0;   // 앞 묶음이 아래로 요구하는 빈 자리 (QR 둘레 여백)
  const gap = (before = GAP) => {
    if (!first) y += Math.max(before, after);
    first = false;
    after = 0;
  };

  if (spec.name) {
    gap();
    ctx.font = font(NAME_PX);
    for (const line of wrapText(ctx, spec.name, CW, NAME_MAX_LINES)) {
      ctx.fillText(line, cx, y + NAME_LINE / 2);
      y += NAME_LINE;
    }
  }

  if (spec.barcode) {
    gap();
    // 한 줄에 들어가는 가장 큰 글자로. 가장 작게 해도 넘치면 글자 단위로 줄을 바꾼다
    let px = TEXT_MAX_PX;
    ctx.font = font(px, MONO);
    while (px > TEXT_MIN_PX && ctx.measureText(spec.barcode).width > CW) {
      px -= 2;
      ctx.font = font(px, MONO);
    }
    const lineHeight = px + 8;
    for (const line of chunkText(ctx, spec.barcode, CW)) {
      ctx.fillText(line, cx, y + lineHeight / 2);
      y += lineHeight;
    }
  }

  if (symbol?.kind === '1d') {
    gap();
    drawBars(ctx, symbol.bits, Math.round((W - symbol.widthDots) / 2), y, symbol.moduleDots, symbol.heightDots);
    y += symbol.heightDots;
  } else if (symbol?.kind === 'qr') {
    gap(symbol.quietDots);
    drawQr(ctx, symbol.rows, Math.round((W - symbol.sizeDots) / 2), y, symbol.moduleDots);
    y += symbol.sizeDots;
    after = symbol.quietDots;
  }

  if (spec.description) {
    gap();
    ctx.font = font(DESC_PX, SANS, 600);
    let left = DESC_MAX_LINES;
    for (const paragraph of spec.description.split('\n')) {
      if (left <= 0) break;
      const lines = wrapText(ctx, paragraph, CW, left);
      for (const line of lines) {
        ctx.fillText(line, cx, y + DESC_LINE / 2);
        y += DESC_LINE;
      }
      left -= lines.length;
    }
  }

  // QR 이 맨 아래면 그 둘레 여백만큼은 비워 둔다
  return Math.ceil(y + Math.max(PAD_BOTTOM, after));
}

/**
 * 바코드 라벨 한 장을 그린다.
 *
 * @param {object} spec  { name, barcode, type, description } — 빈 칸은 그 줄을 뺀다
 * @param {object} opts
 * @param {number} opts.widthDots  인쇄 폭 (dots)
 * @returns null                                        인쇄할 내용이 없다
 *        | { error }                                   이 종류·폭으로는 바코드를 만들 수 없다
 *        | { bitmap, lengthMm, widthMm, warning? }
 */
export function renderBarcodeLabel(spec, { widthDots } = {}) {
  const s = normalizeSpec(spec);
  if (!s.name && !s.barcode && !s.description) return null;
  const W = clampWidthDots(widthDots);
  const symbol = planSymbol(s.barcode, s.type, W);
  if (symbol?.error) return { error: symbol.error };
  const out = rasterize(W, (ctx) => paint(ctx, s, symbol, W));
  return symbol?.warning ? { ...out, warning: symbol.warning } : out;
}
