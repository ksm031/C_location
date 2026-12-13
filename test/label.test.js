import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLabelData, splitLocation, groupLocations } from '../src/lib/label/labelData.js';
import { code128Modules, barcodeLengthDots, MODULE_DOTS } from '../src/lib/label/code128.js';
import { HEAD_WIDTH_DOTS } from '../src/lib/printer/bitmap.js';

/* ── 로케이션 단계 표기 ── */
test('splitLocation: [구역, 라인, 번호, 베이, 셀]', () => {
  assert.deepEqual(splitLocation('66-32A10-43-501'), ['32', 'A', '10', '43', '501']);
  assert.deepEqual(splitLocation('42hv5-6-404'), ['42', 'HV', '5', '6', '404'], '66- 생략·소문자 허용');
  assert.equal(splitLocation('66-RCRT60-19-421'), null, '토트 바코드는 로케이션이 아니다');
  assert.equal(splitLocation('임시진열대'), null);
});

test('groupLocations: 앞 단계가 같으면 생략, 바뀐 단계부터 표시', () => {
  const rows = groupLocations([
    '66-32A10-43-501',
    '66-32A10-43-502',
    '66-32A10-44-301',
    '66-32A11-24-505',
    '66-32B11-55-301',
    '66-33C12-33-601',
  ]);
  // 화면에 보이는 글자로 바꿔 비교
  const shown = rows.map(r => r.parts.map((p, i) => (i >= r.from ? p : '')).join('|'));
  assert.deepEqual(shown, [
    '32|A|10|43|501',   // 첫 줄: 전부
    '||||502',          // 베이까지 같음
    '|||44|301',        // 존 같음
    '||11|24|505',      // 번호 바뀜
    '|B|11|55|301',     // 라인 바뀜
    '33|C|12|33|601',   // 구역 바뀜
  ]);
});

test('groupLocations: 같은 코드가 연달아 와도 셀은 항상 보인다', () => {
  const rows = groupLocations(['66-32A10-43-501', '66-32A10-43-501']);
  assert.equal(rows[1].from, 4);
});

test('groupLocations: 형식 밖 코드는 통째로, 그 다음 줄은 다시 전부', () => {
  const rows = groupLocations(['66-32A10-43-501', '수기-진열대', '66-32A10-43-502']);
  assert.equal(rows[1].parts, null);
  assert.equal(rows[2].from, 0);
});

/* ── 라벨 내용 ── */
const stock = {
  reason: 'STOCK_CHECK',
  reported_at: new Date(2026, 11, 13, 7, 5).toISOString(),
  created_by: '민수',
  tote_id: null,
  sys_qty: 12,
  overage_items: [],
  tote_remaining_items: [{ sku_id: null, product_name: ' 뽀로로 팬티 ', barcode: '8801234567890', sys_qty: 12 }],
  locations: [
    { location_code: '66-42C7-62-201' },
    { location_code: '66-33C11-65-601' },
    { location_code: '66-42C7-62-101' },
  ],
};

test('buildLabelData: 재고조사 건', () => {
  const d = buildLabelData(stock, {});
  assert.equal(d.kind, '재고조사');
  assert.deepEqual(d.products, [{ barcode: '8801234567890', name: '뽀로로 팬티', qty: 12 }]);
  assert.deepEqual(d.locations.map(l => l.code), ['66-33C11-65-601', '66-42C7-62-101', '66-42C7-62-201'], '동선 순 정렬');
  assert.equal(d.date, '12.13 07:05');
  assert.equal(d.by, '민수');
});

test('buildLabelData: 기본은 미확인 로케이션만, 끄면 전부', () => {
  const checks = { '66-42C7-62-101': { result: 'not_found' } };
  const d = buildLabelData(stock, checks);
  assert.deepEqual(d.locations.map(l => l.code), ['66-33C11-65-601', '66-42C7-62-201']);
  assert.equal(d.uncheckedLocations, 2);
  assert.equal(d.totalLocations, 3);
  assert.equal(buildLabelData(stock, checks, { onlyUnchecked: false }).locations.length, 3);
});

test('buildLabelData: 상품은 바코드 기준 중복 제거, 초과 항목의 수량은 qty', () => {
  const d = buildLabelData({
    reason: 'OVERAGE', tote_id: '66-RCRT60-19-421',
    overage_items: [{ barcode: 'A1', product_name: '가', qty: 2 }, { barcode: 'A1', product_name: '가', qty: 2 }],
    tote_remaining_items: [{ barcode: 'B2', product_name: '나', sys_qty: 5 }, { barcode: '', product_name: '빈값' }],
    locations: [],
  });
  assert.equal(d.kind, '초과');
  assert.equal(d.toteId, '66-RCRT60-19-421');
  assert.deepEqual(d.products.map(p => [p.barcode, p.qty]), [['A1', 2], ['B2', 5]]);
});

test('buildLabelData: 빈 값에도 죽지 않는다', () => {
  const d = buildLabelData({}, undefined);
  assert.deepEqual([d.products, d.locations, d.kind, d.date], [[], [], '', '']);
});

/* ── 바코드 ── */
test('code128Modules: 막대 패턴, 인코딩 불가면 null', () => {
  const m = code128Modules('8801234567890');
  assert.match(m, /^1[01]+1$/, '검정으로 시작해 검정으로 끝난다');
  assert.equal(m.length, 123);
  assert.equal(code128Modules('한글'), null);
  assert.equal(code128Modules(''), null);
});

test('바코드 길이: 로케이션·영문 바코드는 헤드 폭(48mm)에 가로로 못 넣는다 → 눕혀 인쇄하는 근거', () => {
  // 막대 2 dots(0.25mm)로 줄여도 384 dots 를 넘는다
  for (const v of ['66-42C7-62-201', 'CDJ-DS- LS007-M', '66-33C11-65-601']) {
    assert.ok(barcodeLengthDots(code128Modules(v), 2) > HEAD_WIDTH_DOTS, v);
  }
  // 13자리 숫자만 들어간다
  assert.ok(barcodeLengthDots(code128Modules('8801234567890'), 2) <= HEAD_WIDTH_DOTS);
  assert.equal(MODULE_DOTS, 3);
});
