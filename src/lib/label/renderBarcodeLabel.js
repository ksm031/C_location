/**
 * 바코드 라벨 그리기 (브라우저 캔버스) — 바코드 인쇄 탭. 50×30mm 스티커 한 장에 맞춘다.
 *
 *        상품명            두 줄까지 — 넘치면 뒤를 자른다 (…)
 *      ▌▌▌ 바코드 ▌▌▌     막대 높이는 남는 자리에 맞춰 늘이고 줄인다 (5~15mm)
 *      바코드 값(글자)
 *         설명             한 줄 — 길면 뒤를 자른다 (…)
 *
 * 모두 가운데 정렬. 비워 둔 칸은 그 줄 없이 위아래가 붙는다.
 * 가로 = 인쇄 폭. 세로 = 정해진 높이(pageDots)에 딱 맞춘다:
 *   막대를 가장 낮게 해도 안 들어가면 글자를 단계별로 줄이고, 그래도 안 되면 상품명을 한 줄로 자른다.
 *   남는 자리는 위아래로 나눈다 — 기준은 스티커 한 장 전체 (위 여백이 있으면 그만큼 위로 올려 놓는다).
 */
import {
  PAD_X, PAD_TOP, PAD_BOTTOM, SANS, MONO, font,
  fitText, wrapText, chunkText, drawQr, scaleOf, rasterize, measureHeight, rasterizeFixed, clampWidthDots,
} from './renderLabel.js';
import { planSymbol, BAR_HEIGHT_DOTS } from './barcodeSymbol.js';
import { fitSteps, contentTop } from './labelPaper.js';
import { DOTS_PER_MM, inkRows, shiftRows } from '../printer/bitmap.js';

/** 스티커 용지의 위아래 여백 (dots). 모서리가 둥글어 끝까지 붙이지 않는다 */
const PAGE_PAD = 8;

/** 막대 높이 범위 (dots): 자리가 모자라면 5mm 까지 줄이고, 남으면 15mm 까지 키운다 */
export const MIN_BAR_HEIGHT_DOTS = 40;
export const MAX_BAR_HEIGHT_DOTS = 120;

/**
 * 글자·막대 크기 (dots). scale 1 = 30mm 스티커 한 장을 다 쓸 때 네 줄이 모두 들어가는 크기.
 * 줄일 때도 읽을 수 있는 한도 아래로는 내려가지 않는다 (글자 약 2mm, 막대 높이 5mm).
 */
export function labelMetrics(scale = 1, { padTop = PAD_TOP, padBottom = PAD_BOTTOM } = {}) {
  const s = (base, min) => Math.max(min, Math.round(base * scale));
  const textMaxPx = s(30, 16);
  return {
    namePx: s(26, 18),
    nameLine: s(32, 22),
    textMaxPx,                              // 바코드 값: 한 줄에 들어가는 가장 큰 크기로
    textMinPx: Math.min(18, textMaxPx),
    textLead: s(8, 4),                      // 바코드 값의 줄 높이 = 글자 크기 + 이만큼
    descPx: s(20, 15),
    descLine: s(26, 19),
    gap: s(10, 4),                          // 줄 묶음 사이
    barHeightDots: s(BAR_HEIGHT_DOTS, MIN_BAR_HEIGHT_DOTS),   // 높이가 정해지지 않았을 때만 쓴다
    padTop,
    padBottom,
  };
}

/** 입력값 다듬기: 앞뒤 공백 제거 (스캐너가 붙이는 줄바꿈 포함). 설명의 줄바꿈은 띄어쓰기로 잇는다 */
export function normalizeSpec({ name = '', barcode = '', type = 'code128', description = '' } = {}) {
  return {
    name: String(name).trim(),
    barcode: String(barcode).trim(),
    type,
    description: String(description).split('\n').map(l => l.trim()).filter(Boolean).join(' '),   // 한 줄로
  };
}

/** 인쇄할 내용이 하나라도 있는지 */
export function hasContent(spec) {
  const s = normalizeSpec(spec);
  return Boolean(s.name || s.barcode || s.description);
}

/**
 * 막대 무늬. x 는 첫 모듈 위치. 좌표는 8 dots/mm 기준이고, 실제로는 프린터의 점에 딱 맞춰 칠한다
 * (배율을 걸고 그리면 막대마다 굵기가 달라져 스캐너가 못 읽는다 — moduleDots 는 실제 점으로 정수가 되게 정해져 온다).
 */
function drawBars(ctx, bits, x, y, moduleDots, height) {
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

/**
 * 라벨 전체를 그리고 끝난 y 를 돌려준다 (높이 재기와 실제 그리기에 같이 쓴다).
 * @param {object} m          labelMetrics() 결과
 * @param {number} top        그리기 시작할 y
 * @param {number} nameLines  상품명 줄 수 한도 (1 | 2)
 */
function paint(ctx, spec, symbol, W, m, top = 0, nameLines = 2) {
  const CW = W - PAD_X * 2;
  const cx = W / 2;
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  let y = top + m.padTop;
  let first = true;
  let after = 0;   // 앞 묶음이 아래로 요구하는 빈 자리 (QR 둘레 여백)
  const gap = (before = m.gap) => {
    if (!first) y += Math.max(before, after);
    first = false;
    after = 0;
  };

  if (spec.name) {
    gap();
    ctx.font = font(m.namePx);
    // 한 줄이면 글자 단위로 끝까지 채우고, 두 줄이면 띄어쓰기에서 줄을 바꾼다
    const lines = nameLines > 1 ? wrapText(ctx, spec.name, CW, nameLines) : [fitText(ctx, spec.name, CW)];
    for (const line of lines) {
      ctx.fillText(line, cx, y + m.nameLine / 2);
      y += m.nameLine;
    }
  }

  if (symbol?.kind === '1d') {
    gap();
    drawBars(ctx, symbol.bits, (W - symbol.widthDots) / 2, y, symbol.moduleDots, symbol.heightDots);
    y += symbol.heightDots;
  } else if (symbol?.kind === 'qr') {
    gap(symbol.quietDots);
    drawQr(ctx, symbol.rows, (W - symbol.sizeDots) / 2, y, symbol.moduleDots);
    y += symbol.sizeDots;
    after = symbol.quietDots;
  }

  // 값(글자)은 바코드 바로 아래에 붙인다 — 어느 바코드의 값인지 한눈에 보이게. QR 은 둘레 여백만큼 띄운다
  if (spec.barcode) {
    gap(Math.round(m.gap / 2));
    // 한 줄에 들어가는 가장 큰 글자로. 가장 작게 해도 넘치면 글자 단위로 줄을 바꾼다
    let px = m.textMaxPx;
    ctx.font = font(px, MONO);
    while (px > m.textMinPx && ctx.measureText(spec.barcode).width > CW) {
      px = Math.max(m.textMinPx, px - 2);
      ctx.font = font(px, MONO);
    }
    const lineHeight = px + m.textLead;
    for (const line of chunkText(ctx, spec.barcode, CW)) {
      ctx.fillText(line, cx, y + lineHeight / 2);
      y += lineHeight;
    }
  }

  if (spec.description) {
    gap();
    ctx.font = font(m.descPx, SANS, 600);
    ctx.fillText(fitText(ctx, spec.description, CW), cx, y + m.descLine / 2);
    y += m.descLine;
  }

  // QR 이 맨 아래면 그 둘레 여백만큼은 비워 둔다
  return Math.ceil(y + Math.max(m.padBottom, after));
}

/**
 * 바코드 라벨 한 장을 그린다.
 *
 * @param {object} spec  { name, barcode, type, description } — 빈 칸은 그 줄을 뺀다
 * @param {object} opts
 * @param {number} opts.widthDots  인쇄 폭 (8 dots/mm 기준 — 아래 두 값도)
 * @param {number} [opts.pageDots] 그림 높이. 이 높이에 딱 맞춘 그림이 나온다. 없으면 내용만큼
 * @param {number} [opts.pageTopDots] 스티커 맨 위에서 그림이 시작되는 곳까지. 세로 가운데를 스티커 전체 기준으로 잡는다
 * @param {number} [opts.dotsPerMm] 프린터 해상도. 기본 8 (203dpi). 12 (304dpi) 면 나오는 그림이 1.5배 촘촘하다
 * @returns null                                        인쇄할 내용이 없다
 *        | { error }                                   바코드를 만들 수 없거나, 한 장에 다 안 들어간다
 *        | { bitmap, lengthMm, widthMm, warning? }
 */
export function renderBarcodeLabel(spec, { widthDots, pageDots, pageTopDots = 0, dotsPerMm = DOTS_PER_MM } = {}) {
  const s = normalizeSpec(spec);
  if (!s.name && !s.barcode && !s.description) return null;
  const W = clampWidthDots(widthDots);
  const scale = dotsPerMm / DOTS_PER_MM;   // 실제 점 ÷ 기준 점

  if (!pageDots) {
    const m = labelMetrics();
    const symbol = planSymbol(s.barcode, s.type, W, { dotsPerMm });
    if (symbol?.error) return { error: symbol.error };
    const out = rasterize(W, (ctx) => paint(ctx, s, symbol, W, m), scale);
    return symbol?.warning ? { ...out, warning: symbol.warning } : out;
  }

  // 앞 단계부터 시도해 처음 들어가는 것으로 그린다. 막대는 가장 낮게 놓고 재 본 뒤 남는 자리만큼 키운다
  const H = Math.round(pageDots);
  const tried = new Set();
  for (const step of fitSteps(s.type === 'qr')) {
    const m = labelMetrics(step.scale, { padTop: PAGE_PAD, padBottom: PAGE_PAD });
    const symbol = planSymbol(s.barcode, s.type, W, { barHeightDots: MIN_BAR_HEIGHT_DOTS, qrMaxModuleDots: step.qrMaxModuleDots, dotsPerMm });
    if (symbol?.error) return { error: symbol.error };
    // QR 크기 한도를 낮춰도 실제 크기가 그대로면 다시 재 볼 필요가 없다
    if (symbol?.kind === 'qr') {
      const key = `${step.nameLines}/${step.scale}/${symbol.moduleDots}`;
      if (tried.has(key)) continue;
      tried.add(key);
    }
    let height = measureHeight(W, (ctx) => paint(ctx, s, symbol, W, m, 0, step.nameLines), scale);
    if (height > H) continue;
    if (symbol?.kind === '1d') {
      const grow = Math.min(H - height, MAX_BAR_HEIGHT_DOTS - symbol.heightDots);
      symbol.heightDots += grow;
      height += grow;
    }
    // 맨 위에 붙여 그린 뒤, 실제로 찍히는 부분(검은 점)이 스티커의 세로 가운데에 오도록 내린다.
    // 줄 높이가 아니라 찍힌 모양을 기준으로 해야 눈으로 볼 때 위아래 빈 자리가 같다.
    // 내릴 수 있는 한도는 남는 자리(H - height)까지 — 위아래 여백과 QR 둘레 여백을 지킨다.
    const out = rasterizeFixed(W, H, (ctx) => paint(ctx, s, symbol, W, m, 0, step.nameLines), scale);
    const ink = inkRows(out.bitmap);
    if (ink) {
      // 여기서부터는 그림의 실제 행(프린터의 점)으로 센다
      const topRows = Math.max(0, Math.round((Number(pageTopDots) || 0) * scale));
      const target = contentTop(out.bitmap.heightDots, topRows, ink.last - ink.first + 1);
      out.bitmap = shiftRows(out.bitmap, Math.max(0, Math.min(Math.floor((H - height) * scale), target - ink.first)));
    }
    return symbol?.warning ? { ...out, warning: symbol.warning } : out;
  }
  return { error: '내용이 스티커 한 장에 다 들어가지 않습니다. 바코드 값을 줄이거나 스티커 높이·위 여백 설정을 확인해 주세요.' };
}
