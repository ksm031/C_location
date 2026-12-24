import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  barcodeModules, planSymbol, BARCODE_TYPES, DEFAULT_BARCODE_TYPE,
  QUIET_MODULES, MAX_MODULE_DOTS, BAR_HEIGHT_DOTS,
} from '../src/lib/label/barcodeSymbol.js';
import { normalizeSpec, hasContent, renderBarcodeLabel } from '../src/lib/label/renderBarcodeLabel.js';
import { QR_QUIET_MODULES } from '../src/lib/label/qr.js';

const W = 384;   // 48mm

test('바코드 종류: 128 이 기본, 93 · QR 까지', () => {
  assert.deepEqual(BARCODE_TYPES.map(t => t.id), ['code128', 'code93', 'qr']);
  assert.equal(DEFAULT_BARCODE_TYPE, 'code128');
});

test('CODE 128 무늬: 시작 · 끝 무늬와 길이', () => {
  const digits = barcodeModules('8801234567890', 'code128');
  // 숫자 13자리: 시작C + 6쌍 + B전환 + 1자리 + 체크 = 10기호 × 11 + 끝 13
  assert.equal(digits.length, 10 * 11 + 13);
  assert.ok(digits.startsWith('11010011100'), '숫자로 시작하면 시작 C');
  assert.ok(digits.endsWith('1100011101011'), '끝 무늬');

  const text = barcodeModules('ABC-123', 'code128');
  assert.ok(text.startsWith('11010010000'), '글자로 시작하면 시작 B');
  assert.ok(text.endsWith('1100011101011'));
  assert.equal(barcodeModules('한글', 'code128'), null, '담을 수 없는 글자');
  assert.equal(barcodeModules('', 'code128'), null);
});

test('CODE 93 무늬: (글자 수 + 시작 · 체크 2 · 끝) × 9 + 1, 소문자는 확장으로', () => {
  const upper = barcodeModules('ABC-123', 'code93');
  assert.equal(upper.length, (7 + 4) * 9 + 1);
  assert.ok(upper.startsWith('101011110'), '시작 무늬');
  assert.ok(upper.endsWith('1010111101'), '끝 무늬 + 마감 막대');

  const lower = barcodeModules('abc', 'code93');
  assert.equal(lower.length, (3 * 2 + 4) * 9 + 1, '소문자 한 글자는 기호 둘');
  assert.equal(barcodeModules('한글', 'code93'), null);
});

test('크기 정하기: 폭에 들어가는 가장 굵은 막대 (최대 3 dots), 여백 포함', () => {
  const short = planSymbol('12345678', 'code128', W);
  assert.equal(short.kind, '1d');
  assert.equal(short.moduleDots, MAX_MODULE_DOTS);
  assert.equal(short.widthDots, short.bits.length * 3);
  assert.equal(short.heightDots, BAR_HEIGHT_DOTS);
  assert.equal(short.warning, undefined);

  const ean = planSymbol('8801234567890', 'code128', W);
  assert.equal(ean.moduleDots, 2, '3 dots 로는 여백까지 429 dots 라 넘친다');
  assert.ok((ean.bits.length + QUIET_MODULES * 2) * ean.moduleDots <= W);
  assert.equal(ean.warning, undefined);
});

test('크기 정하기: 1 dot 막대는 경고, 그래도 안 들어가면 오류', () => {
  const long = planSymbol('CDJ-DS- LS007-M', 'code128', W);
  assert.equal(long.moduleDots, 1);
  assert.match(long.warning, /QR/);

  // 같은 값이 CODE 93 으로는 2 dots 에 들어간다 (영문은 93 이 더 짧다)
  const as93 = planSymbol('CDJ-DS- LS007-M', 'code93', W);
  assert.equal(as93.moduleDots, 2);
  assert.equal(as93.warning, undefined);

  assert.match(planSymbol('A'.repeat(60), 'code128', W).error, /너무 길어/);
  assert.match(planSymbol('한글', 'code128', W).error, /CODE 128/);
  assert.match(planSymbol('한글', 'code93', W).error, /CODE 93/);
});

test('크기 정하기: 인쇄 폭을 줄이면 막대도 가늘어진다', () => {
  assert.equal(planSymbol('8801234567890', 'code128', 200).moduleDots, 1);
  assert.match(planSymbol('8801234567890', 'code128', 200).warning, /QR/);
});

test('크기 정하기: QR 은 한글도 되고, 여백까지 폭 안에 들어간다', () => {
  const qr = planSymbol('8801234567890', 'qr', W);
  assert.equal(qr.kind, 'qr');
  assert.equal(qr.rows.length, 21);
  assert.equal(qr.moduleDots, 7);
  assert.equal(qr.sizeDots, 21 * 7);
  assert.equal(qr.quietDots, QR_QUIET_MODULES * 7);

  assert.equal(planSymbol('한글 값', 'qr', W).kind, 'qr');

  const long = planSymbol('x'.repeat(300), 'qr', 200);
  assert.ok(long.moduleDots >= 2);
  assert.ok((long.rows.length + QR_QUIET_MODULES * 2) * long.moduleDots <= 200);
});

test('크기 정하기: 값이 비었으면 기호 없음 (앞뒤 공백은 값이 아니다)', () => {
  assert.equal(planSymbol('', 'code128', W), null);
  assert.equal(planSymbol('   \n', 'qr', W), null);
  assert.equal(planSymbol(' 123 ', 'code128', W).bits, barcodeModules('123', 'code128'));
});

test('입력값 다듬기: 앞뒤 공백 · 빈 줄 제거, 바코드 안쪽 공백은 그대로', () => {
  assert.deepEqual(
    normalizeSpec({ name: '  상품 ', barcode: ' AB 12\n', type: 'code93', description: ' 첫 줄 \n\n 둘째 줄 \n' }),
    { name: '상품', barcode: 'AB 12', type: 'code93', description: '첫 줄 둘째 줄' },
  );
  assert.deepEqual(normalizeSpec(), { name: '', barcode: '', type: 'code128', description: '' });
});

test('인쇄할 내용: 하나라도 있으면 인쇄, 전부 비면 없음', () => {
  assert.equal(hasContent({ name: ' ', barcode: '', description: '\n' }), false);
  assert.equal(hasContent({ name: '상품' }), true);
  assert.equal(hasContent({ description: '메모' }), true);
  assert.equal(renderBarcodeLabel({ name: '', barcode: '  ', description: '' }, { widthDots: W }), null);
});

test('바코드를 만들 수 없으면 그리지 않고 이유를 돌려준다', () => {
  const out = renderBarcodeLabel({ name: '상품', barcode: '한글', type: 'code128' }, { widthDots: W });
  assert.match(out.error, /QR/);
  assert.equal(out.bitmap, undefined);
});

test('크기 정하기: 1 dot 뿐이면 좌우 여백을 줄여서라도 2 dots 로 찍는다', () => {
  // 규격 여백(10모듈)으로는 396 dots 가 필요해 1 dot 였던 값 — 여백을 1.75mm 로 줄이면 2 dots 가 들어간다
  const mixed = planSymbol('LE4R001BWH265', 'code128', W);
  assert.equal(mixed.bits.length, 178);
  assert.equal(mixed.moduleDots, 2);
  assert.equal(mixed.quietDots, 14);
  assert.equal(mixed.warning, undefined, '여백이 1.5mm 이상이면 알리지 않는다');

  // 토트 바코드: CODE 128 은 막대만 444 dots 라 2 dots 가 안 된다 → 1 dot, CODE 93 을 권한다
  const tote128 = planSymbol('66-RCRT0AR-26-361', 'code128', W);
  assert.equal(tote128.moduleDots, 1);
  assert.match(tote128.warning, /CODE 93/);
  assert.match(tote128.warning, /QR/);
  // CODE 93 은 막대 380 dots → 여백 2 dots 씩 남기고 딱 들어간다. 여백이 좁다고 알린다
  const tote93 = planSymbol('66-RCRT0AR-26-361', 'code93', W);
  assert.equal(tote93.moduleDots, 2);
  assert.equal(tote93.widthDots, 380);
  assert.equal(tote93.quietDots, 2);
  assert.match(tote93.warning, /여백/);

  // 규격 여백으로 2 dots 가 되는 값은 그대로다 (여백을 줄여 3 dots 로 키우지 않는다)
  const ean = planSymbol('8801234567890', 'code128', W);
  assert.equal(ean.moduleDots, 2);
  assert.ok(ean.quietDots >= QUIET_MODULES * 2);
  // 어떤 경우에도 막대는 인쇄 폭 안에 들어간다
  for (const v of ['LE4R001BWH265', '66-RCRT0AR-26-361', 'CDJ-DS- LS007-M', '8801234567890']) {
    for (const t of ['code128', 'code93']) {
      for (const w of [200, 300, 384]) {
        const p = planSymbol(v, t, w);
        if (p.error) continue;
        assert.ok(p.widthDots + p.quietDots * 2 <= w, `${v} ${t} ${w}`);
        assert.ok(p.quietDots >= 2 || p.moduleDots === 1, `${v} ${t} ${w}`);
      }
    }
  }
});

// ── 해상도가 다른 프린터 (304dpi = 12 dots/mm) ───────────────────────────────

test('304dpi: 막대 굵기는 프린터의 실제 점으로 정수 — 크기는 8 dots/mm 기준으로 돌려준다', () => {
  const at = (value, type, opts) => planSymbol(value, type, W, { dotsPerMm: 12, ...opts });
  // 짧은 값: 가장 굵게 = 4점 (0.33mm). 203dpi 의 3점(0.375mm)을 넘지 않는 가장 큰 정수
  const short = at('ABC-123', 'code128');
  assert.equal(short.moduleDeviceDots, 4);
  assert.equal(short.moduleDots, 4 / 1.5);
  assert.equal(short.widthDots, short.bits.length * 4 / 1.5);
  assert.equal(short.warning, undefined);
  // 203dpi 에서 1점(0.125mm)밖에 안 되던 토트 번호: 3점(0.25mm)은 안 들어가지만 2점(0.167mm)으로는 들어간다
  const tote = '66-RCRT0AR-26-361';
  assert.equal(planSymbol(tote, 'code128', W).moduleDots, 1);
  const tote304 = at(tote, 'code128');
  assert.equal(tote304.moduleDeviceDots, 2);
  assert.ok(tote304.bits.length * 3 > 576 - 6, '3점은 폭을 넘는다');
  assert.match(tote304.warning, /가늘게\(0\.167mm\)/);
  // 인쇄 폭(576점)을 넘지 않는다 · 좌우 여백은 음수가 아니다
  for (const v of ['8801234567890', 'WHKR10123895329', 'S0037578477819', tote]) {
    for (const t of ['code128', 'code93']) {
      const p = at(v, t);
      assert.ok(Number.isInteger(p.moduleDeviceDots) && p.moduleDeviceDots >= 1, `${v} ${t}`);
      assert.ok(p.bits.length * p.moduleDeviceDots <= 576, `${v} ${t}`);
      assert.ok(p.quietDots >= 0, `${v} ${t}`);
    }
  }
});

test('304dpi: 가늘게 찍힐 때의 안내는 실제 굵기(mm)로 적는다', () => {
  // 203dpi: 1점 = 0.125mm (전과 같은 글)
  const thin203 = planSymbol('8801234567890', 'code128', 200);
  assert.match(thin203.warning, /가장 가늘게\(0\.125mm\)/);
  // 304dpi: 같은 폭(25mm = 300점)에서 2점 = 0.167mm
  const thin304 = planSymbol('8801234567890', 'code128', 200, { dotsPerMm: 12 });
  assert.equal(thin304.moduleDeviceDots, 2);
  assert.match(thin304.warning, /가늘게\(0\.167mm\)/);
  assert.doesNotMatch(thin304.warning, /가장 가늘게/);
});

test('304dpi QR: 한 칸은 실제 점의 정수배, 크기 한도는 203dpi 때의 물리 크기를 넘지 않는다', () => {
  const base = planSymbol('8801234567890', 'qr', W);
  const fine = planSymbol('8801234567890', 'qr', W, { dotsPerMm: 12 });
  assert.equal(base.moduleDots, 7);
  assert.equal(fine.moduleDeviceDots, 10, '7 × 1.5 = 10.5 → 10점');
  assert.ok(fine.moduleDots <= base.moduleDots);
  assert.equal(fine.sizeDots, fine.rows.length * 10 / 1.5);
  assert.equal(fine.quietDots, QR_QUIET_MODULES * 10 / 1.5);
  // 스티커에 맞추느라 칸을 줄일 때: 2dot(0.25mm) 한도 = 3점
  assert.equal(planSymbol('8801234567890', 'qr', W, { dotsPerMm: 12, qrMaxModuleDots: 2 }).moduleDeviceDots, 3);
  assert.equal(planSymbol('8801234567890', 'qr', W, { dotsPerMm: 12, qrMaxModuleDots: 0 }).moduleDeviceDots, 3);
  // 기본 해상도에서는 moduleDeviceDots 와 moduleDots 가 같다
  assert.equal(base.moduleDeviceDots, base.moduleDots);
});
