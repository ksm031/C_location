/**
 * 입고 대기 라벨 그리기 (브라우저 캔버스). 연속 용지라 상품 수만큼 아래로 길어진다.
 *
 *   외부 발주번호
 *   148360051
 *   ▌▌▌ CODE 128 ▌▌▌
 *   ═════════════════
 *   상품명 (줄바꿈)      12개
 *   ─────────────────
 *   상품명              3개
 *   ═════════════════
 *   2종              총 15개
 *
 * 상품은 이름과 수량만 적는다 (바코드 없음). 좌표는 8 dots/mm 기준 — renderLabel.js 참고.
 */
import {
  PAD_X, PAD_TOP, PAD_BOTTOM, SANS, MONO, font, fitText, wrapText, drawBars, rasterize, clampWidthDots,
} from './renderLabel.js';
import { planSymbol } from './barcodeSymbol.js';
import { DOTS_PER_MM } from '../printer/bitmap.js';

const NAME_LINE = 32;
const NAME_MAX_LINES = 4;

function paint(ctx, { poNo, products }, symbol, W) {
  const right = W - PAD_X;
  const CW = W - PAD_X * 2;
  const rule = (y, h) => ctx.fillRect(PAD_X, y, CW, h);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  let y = PAD_TOP;

  ctx.textAlign = 'center';
  ctx.font = font(22, SANS, 600);
  ctx.fillText('외부 발주번호', W / 2, y + 14);
  y += 32;
  let px = 52;
  ctx.font = font(px, MONO);
  while (px > 20 && ctx.measureText(poNo).width > CW) { px -= 2; ctx.font = font(px, MONO); }
  ctx.fillText(fitText(ctx, poNo, CW), W / 2, y + px / 2);
  y += px + 12;
  drawBars(ctx, symbol.bits, (W - symbol.widthDots) / 2, y, symbol.moduleDots, symbol.heightDots);
  y += symbol.heightDots + 16;
  rule(y, 4);
  y += 4;

  products.forEach((p, i) => {
    if (i > 0) rule(y, 1);
    y += 12;
    const qty = `${p.qty}개`;
    ctx.font = font(34);
    const qtyWidth = ctx.measureText(qty).width;
    ctx.textAlign = 'right';
    ctx.fillText(qty, right, y + NAME_LINE / 2);
    ctx.textAlign = 'left';
    ctx.font = font(24, SANS, 600);
    for (const line of wrapText(ctx, p.name, CW - qtyWidth - 14, NAME_MAX_LINES)) {
      ctx.fillText(line, PAD_X, y + NAME_LINE / 2);
      y += NAME_LINE;
    }
    y += 12;
  });

  rule(y, 4);
  y += 14;
  ctx.font = font(26);
  ctx.textAlign = 'left';
  ctx.fillText(`${products.length}종`, PAD_X, y + 16);
  ctx.textAlign = 'right';
  ctx.fillText(`총 ${products.reduce((s, p) => s + p.qty, 0)}개`, right, y + 16);
  return Math.ceil(y + 32 + PAD_BOTTOM);
}

/**
 * @param {{ poNo: string, products: { name: string, qty: number }[] }} data
 * @returns null | { error } | { bitmap, lengthMm, widthMm, warning? }
 */
export function renderInboundLabel(data, { widthDots, dotsPerMm = DOTS_PER_MM } = {}) {
  if (!data.poNo || data.products.length === 0) return null;
  const W = clampWidthDots(widthDots);
  const symbol = planSymbol(data.poNo, 'code128', W, { dotsPerMm });
  if (symbol.error) return { error: symbol.error };
  const out = rasterize(W, ctx => paint(ctx, data, symbol, W), dotsPerMm / DOTS_PER_MM);
  return symbol.warning ? { ...out, warning: symbol.warning } : out;
}
