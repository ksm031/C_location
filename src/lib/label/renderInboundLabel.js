/**
 * 입고 대기 라벨 그리기 (브라우저 캔버스). 상품 하나에 스티커 한 장.
 *
 *   ▌▌▌ 외부 발주번호 (CODE 128) ▌▌▌
 *      외부발주번호 900000001
 *   ─────────────────────────────
 *   RTEST12345678                  ← 상품 바코드 (글자만). 이름보다 중요해서 크게, 절대 자르지 않는다
 *   상품명 (작게, 줄바꿈)      12EA
 *
 * 정해진 높이(pageDots)에 딱 맞춘다: 모자라면 상품명부터 줄이고 자른다. 그래도 모자라면(위 여백을 두는 프린터)
 * 수량을 상품 바코드 옆으로 올린다. 남는 자리는 막대를 키운다.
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

const PO_CAPTION = '외부발주번호';

/** 시도 순서. whole = 상품명이 다 들어갈 때만 쓴다 · compact = 수량을 상품 바코드와 같은 줄에 */
const STEPS = [
  ...[1, 0.9, 0.8].map(scale => ({ scale, lines: 3, whole: true })),
  ...[0.9, 0.8].map(scale => ({ scale, lines: 2 })),
  ...[0.8, 0.7].map(scale => ({ scale, lines: 1 })),
  ...[0.8, 0.7, 0.6, 0.5].map(scale => ({ scale, lines: 1, compact: true })),
];

/** 폭에 들어가는 가장 큰 글자 크기를 골라 ctx.font 에 건다. min 으로도 넘치면 null */
function fitMono(ctx, text, width, max, min) {
  for (let px = max; px >= min; px--) {
    ctx.font = font(px, MONO);
    if (ctx.measureText(text).width <= width) return px;
  }
  return null;
}

/** 그리고 끝난 y 를 돌려준다. 이 단계로는 담을 수 없으면 Infinity */
function paint(ctx, { poNo, barcode, name, qty }, symbol, W, { scale, lines: maxLines, whole, compact }, top = 0) {
  const s = (base, min) => Math.max(min, Math.round(base * scale));
  const CW = W - PAD_X * 2;
  const gap = s(8, 5);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  let y = top + PAGE_PAD;

  drawBars(ctx, symbol.bits, (W - symbol.widthDots) / 2, y, symbol.moduleDots, symbol.heightDots);
  y += symbol.heightDots + 4;

  const captionFont = font(s(22, 17), SANS, 600);
  ctx.font = captionFont;
  const captionWidth = ctx.measureText(PO_CAPTION).width + 10;
  const poPx = fitMono(ctx, poNo, CW - captionWidth, s(32, 20), 14);
  if (!poPx) return Infinity;
  const poLeft = (W - captionWidth - ctx.measureText(poNo).width) / 2;
  ctx.textAlign = 'left';
  ctx.fillText(poNo, poLeft + captionWidth, y + poPx / 2);
  ctx.font = captionFont;
  ctx.fillText(PO_CAPTION, poLeft, y + poPx / 2);
  y += poPx + gap;
  ctx.fillRect(PAD_X, y, CW, 2);
  y += 2 + gap;

  const qtyPx = s(46, 28);
  const qtyText = `${qty}EA`;
  ctx.font = font(qtyPx);
  const besideQty = CW - ctx.measureText(qtyText).width - 14;
  const drawQty = (mid) => {
    ctx.textAlign = 'right';
    ctx.font = font(qtyPx);
    ctx.fillText(qtyText, W - PAD_X, mid);
    ctx.textAlign = 'left';
  };

  const codePx = fitMono(ctx, barcode, compact ? besideQty : CW, s(46, 28), 14);
  if (!codePx) return Infinity;
  const codeRow = compact ? qtyPx : codePx;
  ctx.textAlign = 'left';
  ctx.fillText(barcode, PAD_X, y + codeRow / 2);
  if (compact) drawQty(y + codeRow / 2);
  y += codeRow + (compact ? 0 : 6);

  const line = s(27, 20);
  ctx.font = font(s(22, 17), SANS, 600);
  const lines = name ? wrapText(ctx, name, compact ? CW : besideQty, maxLines) : [];
  if (whole && lines[lines.length - 1]?.endsWith('…')) return Infinity;
  const block = compact ? lines.length * line : Math.max(lines.length * line, qtyPx);
  lines.forEach((l, i) => ctx.fillText(l, PAD_X, y + (block - lines.length * line) / 2 + line * (i + 0.5)));
  if (!compact) drawQty(y + block / 2);
  return Math.ceil(y + block + PAGE_PAD);
}

/**
 * @param {{ poNo: string, barcode: string, name: string, qty: number }} data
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
