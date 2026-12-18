import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBulkLines, addBulkItems, MAX_BULK_ITEMS } from '../src/lib/label/bulkList.js';
import { MAX_LABEL_QTY } from '../src/lib/label/labelList.js';

test('여러 개 입력: 한 줄에 바코드 하나 — 빈 줄과 앞뒤 공백은 버린다', () => {
  assert.deepEqual(parseBulkLines('8801234567890\n\n  LE4R001BWH265  \r\n66-RCRT0AR-26-999\n'), [
    { barcode: '8801234567890', name: '', description: '' },
    { barcode: 'LE4R001BWH265', name: '', description: '' },
    { barcode: '66-RCRT0AR-26-999', name: '', description: '' },
  ]);
  assert.deepEqual(parseBulkLines(''), []);
  assert.deepEqual(parseBulkLines(null), []);
});

test('여러 개 입력: 엑셀에서 복사한 줄은 탭으로 바코드 · 상품명 · 설명을 나눈다', () => {
  assert.deepEqual(parseBulkLines('8801234567890\t치약 세트\t2층 A열\nR264130860003\t칫솔\n\t바코드 없는 줄\n'), [
    { barcode: '8801234567890', name: '치약 세트', description: '2층 A열' },
    { barcode: 'R264130860003', name: '칫솔', description: '' },
  ]);
  // 바코드 안의 띄어쓰기는 그대로 둔다 (탭만 칸을 나눈다)
  assert.equal(parseBulkLines('AB 12')[0].barcode, 'AB 12');
});

test('여러 개 입력: 목록에 더한다 — 새 줄은 1장, 순서는 적은 대로', () => {
  const { items, added, repeated, dropped } = addBulkItems([], 'A1\nB2\nC3');
  assert.deepEqual(items.map(i => [i.barcode, i.qty]), [['A1', 1], ['B2', 1], ['C3', 1]]);
  assert.deepEqual([added, repeated, dropped], [3, 0, 0]);
});

test('여러 개 입력: 같은 바코드는 줄을 늘리지 않고 장수를 올린다', () => {
  const first = addBulkItems([], 'A1\nB2\nA1\nA1');
  assert.deepEqual(first.items.map(i => [i.barcode, i.qty]), [['A1', 3], ['B2', 1]]);
  assert.deepEqual([first.added, first.repeated], [2, 2]);
  // 이미 목록에 있는 것을 또 넣어도 같다. 원래 목록은 바뀌지 않는다
  const before = [{ barcode: 'A1', name: '', description: '', qty: 2 }];
  const second = addBulkItems(before, 'A1\nC3');
  assert.deepEqual(second.items.map(i => [i.barcode, i.qty]), [['A1', 3], ['C3', 1]]);
  assert.equal(before[0].qty, 2);
  // 장수는 한도를 넘지 않는다
  const full = addBulkItems([{ barcode: 'A1', name: '', description: '', qty: MAX_LABEL_QTY }], 'A1');
  assert.equal(full.items[0].qty, MAX_LABEL_QTY);
});

test('여러 개 입력: 손으로 고친 상품명 · 설명은 다시 넣어도 그대로 둔다', () => {
  const edited = [{ barcode: 'A1', name: '내가 고친 이름', description: '', qty: 1 }];
  const { items } = addBulkItems(edited, 'A1\t엑셀의 이름\t엑셀의 설명');
  assert.equal(items[0].name, '내가 고친 이름');
  assert.equal(items[0].description, '엑셀의 설명');   // 비어 있던 칸만 채운다
});

test('여러 개 입력: 가짓수 한도를 넘는 줄은 넣지 않고 몇 줄인지 알린다', () => {
  const text = Array.from({ length: MAX_BULK_ITEMS + 5 }, (_, i) => `CODE${i}`).join('\n');
  const { items, added, dropped } = addBulkItems([], text);
  assert.equal(items.length, MAX_BULK_ITEMS);
  assert.deepEqual([added, dropped], [MAX_BULK_ITEMS, 5]);
  // 한도가 찼어도 이미 있는 바코드의 장수는 올릴 수 있다
  assert.equal(addBulkItems(items, 'CODE0').items[0].qty, 2);
});
