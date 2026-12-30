import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planProductBars, planToteBars } from '../src/lib/label/renderLabel.js';
import { buildLabelData, splitLocation, groupLocations, matchTexts, MATCH_MARKS, DEFAULT_MATCH_MARK } from '../src/lib/label/labelData.js';
import { barcodeModules } from '../src/lib/label/barcodeSymbol.js';
import { qrMatrix } from '../src/lib/label/qr.js';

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
  assert.deepEqual(d.products, [{ barcode: '8801234567890', name: '뽀로로 팬티', qty: 12, qtyText: '12개' }]);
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

test('buildLabelData: 사람이 뺀 로케이션은 찍지 않고, 고르는 목록에는 남는다', () => {
  const checks = { '66-42C7-62-101': { result: 'not_found' } };
  const excluded = new Set(['66-33C11-65-601', '66-42C7-62-101']);
  const d = buildLabelData(stock, checks, { excluded });
  assert.deepEqual(d.locations.map(l => l.code), ['66-42C7-62-201']);
  assert.deepEqual(d.candidates.map(l => l.code), ['66-33C11-65-601', '66-42C7-62-201']);
  assert.equal(d.excludedLocations, 1, '이미 확인해서 안 나오는 칸은 뺀 수에 세지 않는다');
  assert.equal(buildLabelData(stock, checks, { onlyUnchecked: false, excluded }).excludedLocations, 2);
  assert.equal(buildLabelData(stock, checks).excludedLocations, 0);
});

test('buildLabelData: 상품은 바코드 기준 중복 제거, 초과 항목의 수량은 qty', () => {
  const d = buildLabelData({
    reason: 'OVERAGE', tote_id: '66-RCRT60-19-421',
    overage_items: [{ barcode: 'A1', product_name: '가', qty: 2 }, { barcode: 'A1', product_name: '가', qty: 2 }],
    tote_remaining_items: [{ barcode: 'B2', product_name: '나', sys_qty: 5 }, { barcode: '', product_name: '빈값' }],
    locations: [],
  });
  assert.equal(d.kind, '진열오류');
  assert.equal(buildLabelData({ reason: 'SHORTAGE' }).kind, '진열오류');
  assert.equal(d.toteId, '66-RCRT60-19-421');
  assert.deepEqual(d.products.map(p => [p.barcode, p.qty, p.qtyText]), [['A1', 2, '2개 남음'], ['B2', 5, '5개 부족']]);
});

test('buildLabelData: 신고자는 오류보고 작업자, 없으면 등록자', () => {
  assert.equal(buildLabelData({ worker: '영희', created_by: '민수' }).by, '영희');
  assert.equal(buildLabelData({ worker: null, created_by: '민수' }).by, '민수');
  assert.equal(buildLabelData({}).by, '');
});

test('buildLabelData: 재고조사 수량은 등록할 때 고른 구분을 따른다', () => {
  const make = (extra) => buildLabelData({
    reason: 'STOCK_CHECK', sys_qty: 3,
    tote_remaining_items: [{ barcode: 'A1', product_name: '가', sys_qty: 3, ...extra }],
  }).products[0].qtyText;
  assert.equal(make({ qty_kind: 'short' }), '3개 부족');
  assert.equal(make({ qty_kind: 'over' }), '3개 남음');
  assert.equal(make({}), '3개');                      // 예전에 등록한 건 · 구분 없이 등록한 건
  assert.equal(make({ qty_kind: 'weird' }), '3개');
});

test('buildLabelData: 빈 값에도 죽지 않는다', () => {
  const d = buildLabelData({}, undefined);
  assert.deepEqual([d.products, d.locations, d.kind, d.date], [[], [], '', '']);
});

/* ── QR ── */
test('qrMatrix: 정사각 무늬, 값이 길수록 큰 판', () => {
  const small = qrMatrix('8801234567890');
  assert.equal(small.length, 21);
  assert.ok(small.every(row => /^[01]{21}$/.test(row)));
  // 왼쪽 위 위치 찾기 무늬(7x7 테두리)가 있어야 스캐너가 잡는다
  assert.equal(small[0].slice(0, 7), '1111111');
  assert.equal(small[1].slice(0, 7), '1000001');
  assert.equal(qrMatrix('CDJ-DS- LS007-M').length, 25, '공백이 든 영문 바코드');
  assert.equal(qrMatrix('66-33C11-65-601').length, 25);
});

test('qrMatrix: 같은 값은 같은 무늬, 빈 값은 null', () => {
  assert.deepEqual(qrMatrix('66-42C7-62-201'), qrMatrix('66-42C7-62-201'));
  assert.notDeepEqual(qrMatrix('66-42C7-62-201'), qrMatrix('66-42C7-62-202'));
  assert.equal(qrMatrix(''), null);
  assert.equal(qrMatrix(null), null);
});

// ── 찾는 상품이 진열된 칸 표시 ───────────────────────────────────────────────

test('buildLabelData: 찾는 상품이 진열된 로케이션에만 수량이 붙는다', () => {
  const at = (code, ...items) => ({ location_code: code, items: items.map(([barcode, display_qty]) => ({ barcode, display_qty })) });
  const report = {
    reason: 'SHORTAGE',
    tote_remaining_items: [{ barcode: '8801234567890', sys_qty: 1 }, { barcode: 'AB-777', sys_qty: 2 }],
    locations: [
      at('66-33B3-10-401', ['111', 9]),
      at('66-33B3-10-403', [' 8801234567890 ', 3], ['111', 5], ['8801234567890', 1]),
      at('66-33B3-10-406', ['8801234567890', 2], ['AB-777', 5]),
      at('66-33B3-12-402', ['AB-777', undefined]),
      { location_code: '66-33B3-14-403' },
    ],
  };
  const d = buildLabelData(report, {});
  assert.deepEqual(d.locations.map(l => l.match), [
    null,
    { qty: 4, tails: ['890'] },            // 같은 상품이 여러 번 진열됐으면 합친다
    { qty: 7, tails: ['890', '777'] },
    { qty: 1, tails: ['777'] },            // 수량을 모르면 1 (앱 상세 화면과 같은 규칙)
    null,
  ]);
  assert.equal(d.matchedLocations, 3);
  // 이미 확인해서 라벨에서 빠진 칸은 세지 않는다
  assert.equal(buildLabelData(report, { '66-33B3-10-403': { result: 'found' } }).matchedLocations, 2);
});

test('matchTexts: 한 종이면 수량만, 여러 종이면 어느 상품인지도', () => {
  assert.deepEqual(matchTexts({ qty: 4, tails: ['890'] }, 1), ['4개']);
  assert.deepEqual(matchTexts({ qty: 4, tails: ['890'] }, 2), ['890 4개', '4개']);
  assert.deepEqual(matchTexts({ qty: 7, tails: ['890', '777'] }, 3), ['2종 7개', '7개']);
});

test('표시 방식: 기본은 점, 끌 수 있다', () => {
  assert.equal(DEFAULT_MATCH_MARK, 'dot');
  assert.deepEqual(MATCH_MARKS.map(m => m.id), ['dot', 'qty', 'invert', 'none']);
});

// ── 상품 바코드 종류 ─────────────────────────────────────────────────────────

test('planProductBars: QR 이면 막대가 없고, 막대로 못 찍는 상품만 QR 로 돌린다', () => {
  const products = [{ barcode: '8801234567890' }, { barcode: '한글바코드123' }];
  assert.deepEqual(planProductBars(products, 'qr', 384), { bars: [null, null] });
  for (const type of ['code128', 'code93']) {
    const { bars, warning } = planProductBars(products, type, 384);
    assert.equal(bars[0].kind, '1d', type);
    assert.ok(bars[0].widthDots <= 384);
    assert.equal(bars[1], null);
    assert.match(warning, /…123 는 CODE (128|93) 로 이 폭에 찍을 수 없어 QR 로 찍습니다/);
  }
  assert.equal(planProductBars(products.slice(0, 1), 'code128', 384).warning, undefined);
  // 304dpi 에서도 폭을 넘지 않는다
  assert.ok(planProductBars(products, 'code128', 384, 12).bars[0].widthDots <= 384);
});

// ── 토트 바코드 ──────────────────────────────────────────────────────────────

test('planToteBars: 토트번호를 CODE 93 으로 48mm 에 0.25mm 굵기로, 높이는 상품 바코드의 절반', () => {
  for (const id of ['66-RCRT60-19-421', '66-RCRT0AR-26-361']) {
    for (const dpmm of [8, 12]) {
      const { bars } = planToteBars(id, 384, dpmm);
      assert.equal(bars.kind, '1d');
      assert.ok(bars.widthDots <= 384);
      assert.equal(bars.heightDots, planProductBars([{ barcode: '8801234567890' }], 'code128', 384, dpmm).bars[0].heightDots / 2);
      assert.equal(bars.bits, barcodeModules(id, 'code93'));
      assert.equal(bars.moduleDots, 2);
    }
  }
});

test('planToteBars: 점 하나짜리 막대일 때만 알리고, 안 들어가면 번호만, 토트가 없으면 조용히 뺀다', () => {
  const id = '66-RCRT60-19-421';
  assert.match(planToteBars(id, 280, 8).warning, /0\.125mm/);   // 35mm 폭
  assert.equal(planToteBars(id, 384, 8).warning, undefined);
  assert.equal(planToteBars(id, 384, 12).warning, undefined);
  assert.equal(planToteBars(id, 576, 8).warning, undefined);
  assert.equal(planToteBars(id, 200, 8).bars, null);
  assert.match(planToteBars(id, 200, 8).warning, /번호만/);
  assert.deepEqual(planToteBars(null, 384, 8), { bars: null });
});
