/**
 * 입고 대기 라벨 그리기 (브라우저 캔버스). 상품 하나에 스티커 한 장.
 *
 *   ▌▌▌ 외부 발주번호 (CODE 128) ▌▌▌
 *            148360051
 *   ─────────────────────────────
 *   상품명 (줄바꿈)            12EA
 *
 * 상품은 이름과 수량만 적는다 (상품 바코드 없음). 정해진 높이(pageDots)에 딱 맞춘다:
 * 상품명이 잘리지 않는 가장 큰 글자를 먼저 찾고, 없으면 상품명 뒤를 자른다. 남는 자리는 막대를 키운다.
 * 좌표는 8 dots/mm 기준 — renderLabel.js 참고.
 */
import {
  PAD_X, SANS, MONO, font, wrapText, drawBars, measureHeight, rasterizeFixed, clampWidthDots,
} from './renderLabel.js';
import { planSymbol } from './barcodeSymbol.js';
import { MIN_BAR_HEIGHT_DOTS, MAX_BAR_HEIGHT_DOTS } from './renderBarcodeLabel.js';
import { contentTop } from './labelPaper.js';
import { DOTS_PER_MM } from '../printer/bitmap.js';

const PAGE_PAD = 8;   // 스티커 모서리가 둥글어 끝까지 붙이지 않는다

/** 시도 순서. whole = 상품명이 다 들어갈 때만 쓴다 */
const STEPS = [
  ...[1, 0.9, 0.8, 0.7].map(scale => ({ scale, lines: 4, whole: true })),
  ...[0.8, 0.7].map(scale => ({ scale, lines: 3 })),
  ...[0.8, 0.7].map(scale => ({ scale, lines: 2 })),
  ...[0.7, 0.6, 0.5].map(scale => ({ scale, lines: 1 })),
];

/** 그리고 끝난 y 를 돌려준다. 상품명이 다 들어가야 하는데 잘리면 Infinity */
function paint(ctx, { poNo, name, qty }, symbol, W, { scale, lines: maxLines, whole }, top = 0) {
  const s = (base, min) => Math.max(min, Math.round(base * scale));
  const CW = W - PAD_X * 2;
  const gap = s(8, 5);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  let y = top + PAGE_PAD;

  drawBars(ctx, symbol.bits, (W - symbol.widthDots) / 2, y, symbol.moduleDots, symbol.heightDots);
  y += symbol.heightDots + 4;

  let poPx = s(36, 20);
  ctx.textAlign = 'center';
  ctx.font = font(poPx, MONO);
  while (poPx > 16 && ctx.measureText(poNo).width > CW) { poPx -= 2; ctx.font = font(poPx, MONO); }
  ctx.fillText(poNo, W / 2, y + poPx / 2);
  y += poPx + gap;
  ctx.fillRect(PAD_X, y, CW, 2);
  y += 2 + gap;

  const qtyPx = s(46, 28);
  const qtyText = `${qty}EA`;
  ctx.font = font(qtyPx);
  const nameWidth = CW - ctx.measureText(qtyText).width - 14;
  const line = s(31, 22);
  ctx.font = font(s(26, 18), SANS, 700);
  const lines = wrapText(ctx, name, nameWidth, maxLines);
  if (whole && lines[lines.length - 1]?.endsWith('…')) return Infinity;
  const block = Math.max(lines.length * line, qtyPx);
  ctx.textAlign = 'left';
  lines.forEach((l, i) => ctx.fillText(l, PAD_X, y + (block - lines.length * line) / 2 + line * (i + 0.5)));
  ctx.textAlign = 'right';
  ctx.font = font(qtyPx);
  ctx.fillText(qtyText, W - PAD_X, y + block / 2);
  return Math.ceil(y + block + PAGE_PAD);
}

/**
 * @param {{ poNo: string, name: string, qty: number }} data
 * @param {object} opts  PrintPanel 의 render 인자와 같다 (모두 8 dots/mm 기준)
 * @returns { error } | { bitmap, lengthMm, widthMm, warning? }
 */
export function renderInboundLabel(data, { widthDots, pageDots, pageTopDots = 0, dotsPerMm = DOTS_PER_MM }) {
  const W = clampWidthDots(widthDots);
  const H = Math.round(pageDots);
  const scale = dotsPerMm / DOTS_PER_MM;
  const symbol = planSymbol(data.poNo, 'code128', W, { barHeightDots: MIN_BAR_HEIGHT_DOTS, dotsPerMm });
  if (!symbol) return { error: '외부 발주번호가 없습니다' };
  if (symbol.error) return { error: symbol.error };

  for (const step of STEPS) {
    let height = measureHeight(W, ctx => paint(ctx, data, symbol, W, step), scale);
    if (height > H) continue;
    const grow = Math.min(H - height, MAX_BAR_HEIGHT_DOTS - symbol.heightDots);
    symbol.heightDots += grow;
    height += grow;
    const out = rasterizeFixed(W, H, ctx => paint(ctx, data, symbol, W, step, contentTop(H, pageTopDots, height)), scale);
    return symbol.warning ? { ...out, warning: symbol.warning } : out;
  }
  return { error: '내용이 스티커 한 장에 다 들어가지 않습니다. 스티커 높이·위 여백 설정을 확인해 주세요.' };
}
