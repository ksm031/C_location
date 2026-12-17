import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  labelPaperPlan, fitSteps, LABEL_PAPER_DEFAULTS,
  MIN_LABEL_HEIGHT_MM, MAX_LABEL_HEIGHT_MM, MAX_LABEL_GAP_MM, MIN_PRINT_AREA_MM,
} from '../src/lib/label/labelPaper.js';
import { planSymbol, BAR_HEIGHT_DOTS } from '../src/lib/label/barcodeSymbol.js';
import { labelMetrics, MIN_BAR_HEIGHT_DOTS, MAX_BAR_HEIGHT_DOTS } from '../src/lib/label/renderBarcodeLabel.js';
import { PRINTERS } from '../src/lib/printer/printers.js';
import { buildJob as buildPeriPageJob } from '../src/lib/printer/peripageProtocol.js';
import { buildEscPosJob } from '../src/lib/printer/escpos.js';
import { createBitmap } from '../src/lib/printer/bitmap.js';

const sticker = (over = {}) => ({ ...LABEL_PAPER_DEFAULTS, ...over });

test('기본 치수는 50×30mm 스티커, 설정이 없어도 그 값으로 계산한다', () => {
  assert.deepEqual(LABEL_PAPER_DEFAULTS, { labelHeightMm: 30, labelGapMm: 2, labelTopMm: 12 });
  assert.deepEqual(labelPaperPlan({}, 'pitch'), labelPaperPlan(sticker(), 'pitch'));
  assert.deepEqual(labelPaperPlan(undefined, 'sensor'), labelPaperPlan(sticker(), 'sensor'));
});

test('틈을 감지하는 프린터: 스티커 전체 높이를 그림으로, 이송은 프린터에 맡긴다', () => {
  const plan = labelPaperPlan(sticker(), 'sensor');
  assert.deepEqual(plan, { paper: 'gap', pageDots: 240, feedDots: 0, heightMm: 30, gapMm: 2, topMm: 0 });
});

test('정해진 길이로 내보내는 프린터: 그림 + 이송 = 스티커 높이 + 틈 (위 여백과 무관)', () => {
  for (const labelTopMm of [0, 5, 12, 20]) {
    for (const labelGapMm of [0, 2, 2.5, 3]) {
      const plan = labelPaperPlan(sticker({ labelTopMm, labelGapMm }), 'pitch');
      assert.equal(plan.paper, 'continuous');
      assert.equal(plan.pageDots + plan.feedDots, Math.round((30 + labelGapMm) * 8), `위 여백 ${labelTopMm} · 틈 ${labelGapMm}`);
      assert.equal(plan.pageDots, (30 - labelTopMm) * 8);
    }
  }
  // 기본값 50×30mm: 위 12mm 는 비우고 18mm 에 찍는다
  assert.deepEqual(labelPaperPlan(sticker(), 'pitch'), { paper: 'continuous', pageDots: 144, feedDots: 112, heightMm: 30, gapMm: 2, topMm: 12 });
});

test('범위를 벗어난 값은 맞추고, 입력 중인 빈 값은 기본값으로 본다', () => {
  assert.equal(labelPaperPlan(sticker({ labelHeightMm: 3 }), 'sensor').heightMm, MIN_LABEL_HEIGHT_MM);
  assert.equal(labelPaperPlan(sticker({ labelHeightMm: 999 }), 'sensor').heightMm, MAX_LABEL_HEIGHT_MM);
  assert.equal(labelPaperPlan(sticker({ labelGapMm: 50 }), 'pitch').gapMm, MAX_LABEL_GAP_MM);
  assert.equal(labelPaperPlan(sticker({ labelGapMm: -1 }), 'pitch').gapMm, 0);
  // 위 여백이 높이보다 커도 인쇄 영역은 남는다
  const tall = labelPaperPlan(sticker({ labelTopMm: 99 }), 'pitch');
  assert.equal(tall.topMm, 30 - MIN_PRINT_AREA_MM);
  assert.equal(tall.pageDots, MIN_PRINT_AREA_MM * 8);
  assert.equal(tall.pageDots + tall.feedDots, 32 * 8);

  const blank = labelPaperPlan(sticker({ labelHeightMm: '', labelGapMm: '', labelTopMm: '' }), 'pitch');
  assert.deepEqual(blank, labelPaperPlan(sticker(), 'pitch'));
  const text = labelPaperPlan(sticker({ labelHeightMm: '40', labelGapMm: '2.5', labelTopMm: '10' }), 'pitch');
  assert.deepEqual([text.heightMm, text.gapMm, text.topMm, text.pageDots, text.feedDots], [40, 2.5, 10, 240, 100]);
});

test('실제로 보내는 작업의 이동 길이가 스티커 한 칸과 같다 (PeriPage · Bixolon)', () => {
  const plan = labelPaperPlan(sticker(), 'pitch');
  const bm = createBitmap(384, plan.pageDots);
  const pitch = (30 + 2) * 8;

  // Bixolon(ESC/POS): 래스터 행 수 + ESC J 이송
  let rows = 0, feed = 0;
  for (const chunk of buildEscPosJob(bm, { feedAfterDots: plan.feedDots })) {
    if (chunk[0] === 0x1d && chunk[1] === 0x76) rows += chunk[6] | (chunk[7] << 8);
    if (chunk[0] === 0x1b && chunk[1] === 0x4a) for (let i = 0; i < chunk.length; i += 3) feed += chunk[i + 2];
  }
  assert.equal(rows + feed, pitch);

  // PeriPage: 블록의 행 수 + 꼬리의 ESC J 이송
  const job = buildPeriPageJob(bm, { feedAfterDots: plan.feedDots });
  let ppRows = 0;
  for (const block of job.blocks) {
    const at = block.findIndex((b, i) => b === 0x1d && block[i + 1] === 0x76 && block[i + 2] === 0x30);
    ppRows += block[at + 6] | (block[at + 7] << 8);
  }
  let ppFeed = 0;
  for (let i = 0; i + 2 < job.tail.length && job.tail[i] === 0x1b && job.tail[i + 1] === 0x4a; i += 3) ppFeed += job.tail[i + 2];
  assert.equal(ppRows + ppFeed, pitch);
});

test('프린터마다 스티커 용지의 자리 맞춤 방법과 기본 치수가 있다', () => {
  const feed = Object.fromEntries(PRINTERS.map(p => [p.id, p.labelFeed]));
  assert.deepEqual(feed, { p50: 'sensor', peripage: 'pitch', bixolon: 'pitch' });
  for (const p of PRINTERS) {
    assert.equal(p.defaults.labelHeightMm, 30, `${p.id}: 30mm 스티커가 기본`);
    assert.ok(labelPaperPlan(p.defaults, p.labelFeed).pageDots >= MIN_PRINT_AREA_MM * 8);
  }
});

test('맞춰 보는 순서: 상품명 두 줄을 읽을 만한 크기까지 먼저, 그 다음 한 줄로', () => {
  const plain = fitSteps(false);
  assert.deepEqual(plain.map(s => [s.nameLines, s.scale]), [
    [2, 1], [2, 0.9], [2, 0.8], [2, 0.7],
    [1, 1], [1, 0.9], [1, 0.8], [1, 0.7], [1, 0.6], [1, 0.5],
  ]);
  assert.ok(plain.every(s => s.qrMaxModuleDots === undefined));
});

test('맞춰 보는 순서(QR): 4dot 를 지키려고 글자를 먼저 줄이고, 2dot 는 맨 마지막에만', () => {
  const qr = fitSteps(true);
  const at = (lines, scale, m) => qr.findIndex(s => s.nameLines === lines && s.scale === scale && s.qrMaxModuleDots === m);
  assert.deepEqual(qr.slice(0, 5).map(s => [s.nameLines, s.scale, s.qrMaxModuleDots]), [[2, 1, 7], [2, 1, 6], [2, 1, 5], [2, 1, 4], [2, 0.9, 7]]);
  assert.ok(at(2, 0.7, 4) < at(2, 1, 3), '글자를 0.7배까지 줄여서라도 QR 4dot 를 먼저 지킨다');
  assert.ok(at(2, 0.7, 3) < at(1, 1, 7), '두 줄을 다 해 본 뒤에 한 줄로');
  assert.ok(at(1, 0.7, 3) < at(1, 0.6, 7), 'QR 3dot 가 글자를 더 줄이는 것보다 먼저');
  assert.equal(qr.findIndex(s => s.qrMaxModuleDots === 2), qr.length - 1);
  assert.deepEqual([qr.at(-1).nameLines, qr.at(-1).scale], [1, 0.5]);
  assert.ok(qr.filter(s => s.nameLines === 2).every(s => s.scale >= 0.7 && s.qrMaxModuleDots >= 3));
  const keys = qr.map(s => `${s.nameLines}/${s.scale}/${s.qrMaxModuleDots}`);
  assert.equal(new Set(keys).size, keys.length, '같은 조합을 두 번 시도하지 않는다');
});

test('글자·막대 크기: 상품명 두 줄까지 30mm 스티커에 들어가는 기본 크기, 줄여도 읽을 수 있는 한도 아래로는 안 내려간다', () => {
  const base = labelMetrics();
  assert.deepEqual(
    [base.namePx, base.nameLine, base.textMaxPx, base.textMinPx, base.textLead, base.descPx, base.descLine, base.gap, base.barHeightDots],
    [26, 32, 30, 18, 8, 20, 26, 10, BAR_HEIGHT_DOTS],
  );
  // 상품명 두 줄 · 바코드(가장 낮게) · 값 · 설명 + 사이 간격(값은 바코드에 붙는다) + 위아래 여백 8 → 240 dots 안
  const rest = 8 + base.nameLine * 2 + base.gap + base.gap / 2 + (base.textMaxPx + base.textLead) + base.gap + base.descLine + 8;
  assert.ok(rest + MIN_BAR_HEIGHT_DOTS <= 240, `막대를 뺀 높이 ${rest}`);
  assert.ok(240 - rest >= 64, '상품명이 두 줄이어도 막대 높이 8mm 는 남는다');
  assert.ok(MIN_BAR_HEIGHT_DOTS === 40 && MAX_BAR_HEIGHT_DOTS === 120, '막대 5~15mm');
  const tiny = labelMetrics(0.1);
  assert.ok(tiny.namePx >= 18 && tiny.descPx >= 15 && tiny.textMaxPx >= 16, '글자 약 2mm 이상');
  assert.ok(tiny.textMinPx <= tiny.textMaxPx);
  assert.ok(tiny.barHeightDots >= 40, '막대 높이 5mm 이상');
  const half = labelMetrics(0.5, { padTop: 8, padBottom: 8 });
  assert.deepEqual([half.padTop, half.padBottom], [8, 8]);
  assert.ok(half.nameLine > half.namePx && half.descLine > half.descPx, '줄 높이가 글자보다 크다');
});

test('기호 크기 한도: 막대 높이와 QR 한 칸 크기를 줄일 수 있다 (막대 굵기는 그대로)', () => {
  const normal = planSymbol('8801234567890', 'code128', 384);
  const short = planSymbol('8801234567890', 'code128', 384, { barHeightDots: 40 });
  assert.equal(normal.heightDots, BAR_HEIGHT_DOTS);
  assert.equal(short.heightDots, 40);
  assert.equal(short.moduleDots, normal.moduleDots);
  assert.equal(short.bits, normal.bits);

  const big = planSymbol('8801234567890', 'qr', 384);
  const small = planSymbol('8801234567890', 'qr', 384, { qrMaxModuleDots: 3 });
  assert.ok(big.moduleDots > 3);
  assert.equal(small.moduleDots, 3);
  assert.equal(small.sizeDots, small.rows.length * 3);
  assert.equal(planSymbol('8801234567890', 'qr', 384, { qrMaxModuleDots: 2 }).moduleDots, 2);
  assert.equal(planSymbol('8801234567890', 'qr', 384, { qrMaxModuleDots: 0 }).moduleDots, 2, '2dot 아래로는 안 내려간다');
  assert.deepEqual(planSymbol('8801234567890', 'qr', 384, { qrMaxModuleDots: 7 }), big);
});
