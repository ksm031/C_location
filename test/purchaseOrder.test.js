import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePurchaseOrder, findByBarcode, defaultInboundQty, purchaseOrderUrl } from '../src/lib/purchaseOrder.js';

// 아래 주문, 예약, 하차, 상품 데이터는 테스트용으로 만든 가상 값이다.
const TEXT = `발주 내역 상세
외부 발주번호	발주번호	발주유형	업체명	발주상태	발주일자	운송유형	입고예정일	SKU종수	발주수량	회송수량	입고수량	진열완료
수량	진열오류
수량
900000001	900000002	일반	테스트 업체	완료	2030-01-01	택배	2030-01-02	4	1500	0	1500	1500	0

입고 예약 내역
예약아이디	예약번호	예약시간	총유닛수량	박스수량	파레트수량	트럭숫자	상태
900000003	BOOKING-TEST-001	2030-01-02 09:00:00	100	2	0	0	COMPLETE

하차 내역
하차번호(IBC 바코드)	하차유형	예약번호	운송장번호	하차일시	파레트 수량	박스 수량	하차작업자	이슈유형
IBC-TEST-001	택배	BOOKING-TEST-001	TRACK-TEST-001	2030-01-02 10:00:00	0	2	WORKER-TEST	테스트

상품 정보
SKU ID	외부 SKU ID	상품바코드	상품명	상태	발주
수량	회송
수량	입고
수량	진열완료
수량	진열오류
수량	상품유형	유통기한	제조일자	생산년도	반송장번호
101	201	RTEST100001	테스트 상품 1	완료	10	0	10	10	0	일반	-	-	-	-
102	202	RTEST200001	테스트 상품 2	완료	20	0	20	20	0	일반	-	-	-	-
103	203	RTEST300001	테스트 상품 3	완료	70	0	70	70	0	일반	-	-	-	-
104	204	RTEST800001	테스트 상품 4	완료	1400	0	1400	1400	0	일반	-	-	-	-`;

test('발주 요약과 상품만 읽고 예약·하차 행은 섞이지 않는다', () => {
  const { po, items, missing } = parsePurchaseOrder(TEXT);
  assert.equal(po.po_no, '900000002');
  assert.equal(po.vendor, '테스트 업체');
  assert.equal(items.length, 4);
  assert.equal(missing, 0);
  assert.equal(items.reduce((s, i) => s + i.order_qty, 0), po.order_qty);
  assert.equal(items.reduce((s, i) => s + i.received_qty, 0), po.received_qty);
  assert.deepEqual(items.map(defaultInboundQty), [0, 0, 0, 0]);
});

test('CRLF 와 천 단위 쉼표도 읽는다', () => {
  const r = parsePurchaseOrder(TEXT.replace('완료\t1400\t0\t1400', '완료\t2,400\t100\t1400').replace(/\n/g, '\r\n'));
  assert.equal(r.items.length, 4);
  assert.equal(defaultInboundQty(r.items[3]), 900);
});

test('일부만 복사되면 모자란 종수를 알려준다', () => {
  assert.equal(parsePurchaseOrder(TEXT.split('\n').slice(0, -1).join('\n')).missing, 1);
  assert.deepEqual(parsePurchaseOrder('엉뚱한 글').items, []);
});

test('기본 수량 = 발주 - 회송 - 입고, 음수는 0', () => {
  assert.equal(defaultInboundQty({ order_qty: 10, return_qty: 2, received_qty: 3 }), 5);
  assert.equal(defaultInboundQty({ order_qty: 10, return_qty: 0, received_qty: 12 }), 0);
});

test('바코드 전체 또는 뒷자리로 찾고, 겹치면 전부 돌려준다', () => {
  const { items } = parsePurchaseOrder(TEXT);
  assert.deepEqual(findByBarcode(items, ' rtest100001 ').map(i => i.sku_id), ['101']);
  assert.equal(findByBarcode(items, '001').length, 4);
  assert.equal(findByBarcode(items, '800001').length, 1);
  assert.equal(findByBarcode(items, '01').length, 0);
  assert.equal(findByBarcode(items, '999').length, 0);
  // 전체 일치가 있으면 뒷자리만 같은 다른 상품은 빼고 그 상품만
  assert.deepEqual(findByBarcode([{ barcode: '001' }, { barcode: 'A001' }], '001'), [{ barcode: '001' }]);
});

test('발주 링크는 (외부 발주번호가 아닌) 발주번호로 만든다', () => {
  assert.equal(purchaseOrderUrl(parsePurchaseOrder(TEXT).po.po_no),
    'https://inbound.coupang.com/purchaseOrder/item?purchaseOrderId=900000002');
});
