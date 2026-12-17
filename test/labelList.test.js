import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelListFromText, labelListTotals, normalizeLabelQty, MAX_LABEL_QTY } from '../src/lib/label/labelList.js';

/** 진열작업 오류보고 상세 페이지를 복사한 글 (지어낸 값) */
const ERROR_PAGE = [
  'Coupang',
  '홍길동',
  '진열작업 오류보고 상세',
  '진열 오류 내역',
  '문제보고 번호\t문제보고 일시\t유형\t토트 바코드\t진열 작업자\t문제보고 사유\t문제처리 상태\t문제 항목\t토트 수량\t진열 수량\t보고시 전산수량',
  '66-20261217-00001\t2026-12-17 03:47:06\t반품가용화입고 >> 진열\t66-RCRT0AR-26-999\t10000001\tOVERAGE\t토트수령\t바코드파손\t8\t1\t7',
  '',
  '토트 내역 | 입고 작업대 : -',
  'SKU ID\t상품명\t상품 바코드\t외부 PO/ITR/RTO\t하차 번호\t토트 수량\t작업자\t작업 일시',
  '1001\t치간칫솔 100개 세트\tR264130860003\t27000001\t159000001\t1\t20000001\t2026-12-16 03:13:18',
  '1002\t케이블 니트 아이보리 F\tR259594370039\t27000001\t159000001\t1\t20000001\t2026-12-16 03:13:18',
  '1003\t빗자루 쓰레받기 세트\t8804318448514\t27000001\t159000001\t4\t20000001\t2026-12-16 03:13:18',
  '27000002\t159000002\t2\t20000002\t2026-12-16 04:00:00',
  '1004\t런닝화 블랙/화이트 265\tLE4R001BWH265\t27000001\t159000001\t1\t20000001\t2026-12-16 03:13:18',
  '',
  '진열 내역',
  '엑셀 파일 다운로드  상품의 진열 내역과 실 현황이 일치함을 확인하였습니다.',
  'SKU ID\t상품명\t상품 바코드\t진열 작업자\t진열 일시\t진열 로케이션\t진열 수량',
  '1002\t케이블 니트 아이보리 F\tR259594370039\t10000001\t2026-12-17 03:23:30\t66-23A2-51-204\t1',
  '',
  '토트에 남은 전산재고',
  '재고 수량을 입력한 뒤 화면 하단의 문제처리 완료 버튼을 클릭해 주세요.',
  'SKU ID\t상품명\t상품 바코드\t보고시 전산수량\t현재 전산수량\t실물없음\t재진열 가능\t파손',
  '1001\t치간칫솔 100개 세트\tR264130860003 출력\t1\t1\t',
  '1',
  '0',
  '0',
  '1003\t빗자루 쓰레받기 세트\t8804318448514 출력\t4\t4\t',
  '4',
  '0',
  '0',
  '1004\t런닝화 블랙/화이트 265\tLE4R001BWH265 출력\t1\t1\t',
  '1',
  '0',
  '0',
  '',
  '문제 토트에 전산 재고없이 실물만 남은 재고 (Overage) 등록',
  'SKU ID\t상품명\t상품 바코드\t수량\t등록 일시\t등록 작업자',
  '조회된 데이터가 없습니다.',
  '',
  '문제처리 이력',
  '신고 상태\t문제처리 작업자\t작업 일시',
  '오류보고\t10000001\t2026-12-17 03:47:06',
].join('\n');

test('오류보고 상세 페이지 → 남은 전산재고가 첫 목록, 바코드 뒤의 "출력"은 떼고 수량을 읽는다', () => {
  const list = labelListFromText(ERROR_PAGE);
  assert.equal(list.error, undefined);
  assert.equal(list.title, '토트 66-RCRT0AR-26-999');
  assert.deepEqual(list.sources.map(s => s.id), ['remaining', 'tote', 'displayed']);   // 비어 있는 Overage 는 없다
  assert.deepEqual(list.sources[0].items, [
    { barcode: 'R264130860003', name: '치간칫솔 100개 세트', qty: 1 },
    { barcode: '8804318448514', name: '빗자루 쓰레받기 세트', qty: 4 },
    { barcode: 'LE4R001BWH265', name: '런닝화 블랙/화이트 265', qty: 1 },
  ]);
  assert.deepEqual(labelListTotals(list.sources[0].items), { kinds: 3, sheets: 6 });
});

test('토트 내역은 토트 수량을 쓰고, 같은 상품의 추가 입고 줄은 수량에 더한다', () => {
  const tote = labelListFromText(ERROR_PAGE).sources.find(s => s.id === 'tote');
  assert.deepEqual(tote.items.map(i => [i.barcode, i.qty]), [
    ['R264130860003', 1], ['R259594370039', 1], ['8804318448514', 6], ['LE4R001BWH265', 1],
  ]);
  const displayed = labelListFromText(ERROR_PAGE).sources.find(s => s.id === 'displayed');
  assert.deepEqual(displayed.items, [{ barcode: 'R259594370039', name: '케이블 니트 아이보리 F', qty: 1 }]);
});

test('페이지 앞에 다른 글이 붙어 있어도 읽는다 (확장 프로그램이 넘기는 "document:" 줄 등)', () => {
  const list = labelListFromText(`document:\n${ERROR_PAGE}`);
  assert.equal(list.sources[0].items.length, 3);
});

test('여러 건을 한꺼번에 붙여넣으면 같은 바코드는 한 줄로 합친다', () => {
  const second = ERROR_PAGE.replaceAll('66-RCRT0AR-26-999', '66-RCRT0AR-26-888').replaceAll('66-20261217-00001', '66-20261217-00002');
  const list = labelListFromText(`${ERROR_PAGE}\n${second}`);
  assert.equal(list.title, '토트 2개');
  assert.deepEqual(list.sources[0].items.map(i => [i.barcode, i.qty]), [
    ['R264130860003', 2], ['8804318448514', 8], ['LE4R001BWH265', 2],
  ]);
});

test('상품 목록이 아닌 글은 이유와 함께 빈 목록', () => {
  for (const text of ['', '   ', '안녕하세요', '8801234567890']) {
    const list = labelListFromText(text);
    assert.deepEqual(list.sources, []);
    assert.ok(list.error);
  }
});

test('장수는 0~최대 사이의 정수로 다듬고, 0장은 합계에서 뺀다', () => {
  assert.equal(normalizeLabelQty(''), 0);
  assert.equal(normalizeLabelQty('3'), 3);
  assert.equal(normalizeLabelQty(-2), 0);
  assert.equal(normalizeLabelQty(2.6), 3);
  assert.equal(normalizeLabelQty(999), MAX_LABEL_QTY);
  assert.deepEqual(labelListTotals([{ qty: 2 }, { qty: 0 }, { qty: '' }, { qty: 1 }]), { kinds: 2, sheets: 3 });
  assert.deepEqual(labelListTotals([]), { kinds: 0, sheets: 0 });
});
