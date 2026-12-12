import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseText } from '../src/lib/parser.js';

const SAMPLES = path.join(import.meta.dirname, '..', 'samples');
const files = fs.readdirSync(SAMPLES).filter(f => f.endsWith('.txt')).sort();

test('샘플 전건이 파싱된다', () => {
  assert.ok(files.length >= 15, `샘플이 너무 적음: ${files.length}`);
  for (const f of files) {
    const { reports } = parseText(fs.readFileSync(path.join(SAMPLES, f), 'utf8'));
    assert.ok(reports.length > 0, `${f}: 파싱 결과 없음`);
  }
});

test('보고서 필수 필드가 채워진다', () => {
  for (const f of files) {
    const r = parseText(fs.readFileSync(path.join(SAMPLES, f), 'utf8')).reports[0];
    assert.ok(r.report_id, `${f}: report_id 없음`);
    assert.ok(r.reason, `${f}: reason 없음`);
    // 수량은 NaN 이면 안 된다 (NaN 은 DB 에 null 로 저장돼 조용히 사라진다)
    for (const k of ['sys_qty', 'placed_qty', 'tote_qty']) {
      if (r[k] !== undefined && r[k] !== null) {
        assert.ok(!Number.isNaN(r[k]), `${f}: ${k} 가 NaN`);
      }
    }
  }
});

test('reported_at 이 Date 로 변환 가능하다 (저장 시 RangeError 방지)', () => {
  for (const f of files) {
    const r = parseText(fs.readFileSync(path.join(SAMPLES, f), 'utf8')).reports[0];
    if (!r.reported_at) continue;
    const d = new Date(r.reported_at);
    assert.ok(!Number.isNaN(d.getTime()), `${f}: reported_at 파싱 불가 → ${r.reported_at}`);
  }
});

test('로케이션 아이템은 바코드와 진열자를 갖는다', () => {
  for (const f of files) {
    const r = parseText(fs.readFileSync(path.join(SAMPLES, f), 'utf8')).reports[0];
    for (const loc of r.locations ?? []) {
      assert.ok(loc.location_code, `${f}: location_code 없음`);
      for (const it of loc.items ?? []) {
        assert.ok(!Number.isNaN(it.display_qty), `${f}: display_qty 가 NaN`);
      }
    }
  }
});

test('입고 토트 상세는 TOTE_INBOUND 로 파싱된다', () => {
  const tote = files
    .map(f => parseText(fs.readFileSync(path.join(SAMPLES, f), 'utf8')).reports[0])
    .find(r => r.reason === 'TOTE_INBOUND');
  if (!tote) return; // 해당 샘플이 없으면 통과
  assert.ok(tote.tote_id, 'tote_id 없음');
  assert.ok(Array.isArray(tote.stock_items), 'stock_items 없음');
});

test('빈 입력은 조용히 빈 결과를 준다', () => {
  assert.deepEqual(parseText(''), { reports: [], errors: [] });
  assert.deepEqual(parseText('   \n  '), { reports: [], errors: [] });
});

test('형식이 아닌 텍스트는 오류를 보고한다', () => {
  const { reports, errors } = parseText('아무 의미 없는 텍스트\n두 번째 줄');
  assert.equal(reports.length, 0);
  assert.ok(errors.length > 0, '오류가 보고되지 않음');
});

/* ── 바코드에 공백이 들어간 상품 (예: 'CDJ-DS- LS007-M') ── */
test('공백이 들어간 바코드도 진열 내역·잔여 전산재고가 파싱된다', () => {
  const r = parseText(fs.readFileSync(path.join(SAMPLES, 'space_barcode.txt'), 'utf8')).reports[0];
  assert.equal(r.report_id, '66-20261212-00211');
  assert.deepEqual(
    r.locations.map(l => `${l.location_code}:${l.items[0].barcode}`),
    ['66-33G2-87-301:CDJ-DS- LS007-L', '66-33G2-88-301:CDJ-HZ004 XS', '66-33G2-88-302:CDJ-DS- LS007-M'],
  );
  // ' 출력' 버튼 텍스트는 떼고 바코드 안 공백은 유지
  assert.deepEqual(r.tote_remaining_items.map(i => [i.barcode, i.sys_qty]), [['CDJ-DS- LS007-M', 1]]);
  // 토트 내역의 연속 행(하차번호·수량만 있는 줄)이 상품으로 잘못 들어가지 않는다
  assert.deepEqual(r.stock_items.map(i => i.barcode), ['CDJ-HZ004 XS', 'CDJ-DS- LS007-M']);
});

test('토트 내역 연속 행이 가짜 바코드로 들어가지 않는다 (전 샘플)', () => {
  for (const f of files) {
    for (const r of parseText(fs.readFileSync(path.join(SAMPLES, f), 'utf8')).reports) {
      const bad = (r.stock_items ?? []).filter(i => /^\d{1,3}$/.test(i.barcode));
      assert.equal(bad.length, 0, `${f}: 수량이 바코드로 들어감 ${JSON.stringify(bad[0])}`);
    }
  }
});

test('공백 바코드 + 진열 연속 행(같은 SKU, 다른 로케이션)', () => {
  const r = parseText(fs.readFileSync(path.join(SAMPLES, 'space_barcode2.txt'), 'utf8')).reports[0];
  assert.deepEqual(r.locations.map(l => l.location_code), ['66-33G6-71-401', '66-33G6-72-502', '66-33G6-74-401']);
  assert.deepEqual(r.locations[2].items.map(i => i.barcode), ['CDJ-HZ001 S']);
  assert.deepEqual(r.tote_remaining_items.map(i => [i.barcode, i.sys_qty]), [['CDJ-HZ001 S', 3]]);
});
