import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workDate, shortageReport, canCopyShortage } from '../src/lib/shortageReport.js';

const item = w => ({ barcode: 'X', display_worker: w });
const base = {
  tote_id: '66-RCRT60-21-490', reason: 'SHORTAGE', worker: '진열A', inbound_worker: '입고B', sys_qty: 8,
  locations: [
    { location_code: 'L1', items: [item('진열A')] },
    { location_code: 'L2', items: [item('진열C')] },
  ],
  tote_remaining_items: [{ barcode: '8809732920905', sys_qty: 8 }],
};
const NOW = new Date(2026, 11, 26, 23, 0);
const found = { result: 'found' }, no = { result: 'not_found' };

test('근무일: 자정을 넘겨도 출근한 날짜', () => {
  assert.equal(workDate(new Date(2026, 11, 26, 18, 0)), '2026/12/26');
  assert.equal(workDate(new Date(2026, 11, 27, 0, 0)), '2026/12/26');
  assert.equal(workDate(new Date(2026, 11, 27, 5, 30)), '2026/12/26');
  assert.equal(workDate(new Date(2026, 11, 27, 8, 0)), '2026/12/27');
  assert.equal(workDate(new Date(2027, 0, 1, 3, 0)), '2026/12/31');
});

test('찾으면 진열자 행', () => {
  assert.equal(shortageReport(base, { L1: found }, '나', NOW).text,
    '2026/12/26\t나\tNYS\tShortage\t미진열\t66-RCRT60-21-490\t8809732920905\t8\t66-PRB0-1-2 진열\tStow\t진열A');
});

test('찾은 로케이션의 진열자를 쓰고, 정보가 없으면 신고자', () => {
  assert.equal(shortageReport(base, { L1: no, L2: found }, '나', NOW).person, '진열C');
  const manual = { ...base, locations: [{ location_code: 'L1', items: [] }] };
  assert.equal(shortageReport(manual, { L1: found }, '나', NOW).person, '진열A');
});

test('못 찾으면 입고자 행 (진열자 칸은 비움)', () => {
  assert.equal(shortageReport(base, { L1: no, L2: no }, '나', NOW).text,
    '2026/12/26\t나\tNYS\tShortage\t과입고\t66-RCRT60-21-490\t8809732920905\t8\t수량 부족\tRcv\t\t입고B');
});

test('결과가 안 나왔으면 null', () => {
  assert.equal(shortageReport(base, {}, '나', NOW), null);
  assert.equal(shortageReport(base, { L1: no }, '나', NOW), null);
});

test('여러 종이면 상품별로 한 줄, 같은 바코드는 합산', () => {
  const r = shortageReport({ ...base, tote_remaining_items: [
    { barcode: 'A', sys_qty: 1 }, { barcode: 'B', sys_qty: 2 }, { barcode: 'A', sys_qty: 3 },
  ] }, { L1: found }, '나', NOW);
  assert.deepEqual(r.text.split('\n').map(l => l.split('\t').slice(6, 8)), [['A', '4'], ['B', '2']]);
});

test('지정된 사용자에게만 보인다', () => {
  assert.equal(canCopyShortage({ nickname: '김승민' }), true);
  assert.equal(canCopyShortage({ nickname: '다른사람' }), false);
  assert.equal(canCopyShortage(null), false);
});
