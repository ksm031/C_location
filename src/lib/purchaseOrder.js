/**
 * 인트라넷 '발주 내역 상세' 화면을 통째로 복사한 텍스트 파서
 *
 * 헤더의 '수량' 이 줄바꿈으로 잘려 오므로 헤더 위치에 기대지 않고 데이터 행 모양으로 찾는다.
 */

const NUM = '(-?[\\d,]+)';

/** 외부발주번호 발주번호 유형 업체명 상태 발주일자 운송유형 입고예정일 SKU종수 발주 회송 입고 진열완료 진열오류 */
const PO_ROW = new RegExp(
  `^(\\d+)\\t(\\d+)\\t([^\\t]*)\\t([^\\t]*)\\t([^\\t]*)\\t(\\d{4}-\\d{2}-\\d{2})\\t([^\\t]*)\\t([^\\t]*)\\t${NUM}\\t${NUM}\\t${NUM}\\t${NUM}(?:\\t|$)`
);

/** SKU 외부SKU 바코드 상품명 상태 발주 회송 입고 진열완료 진열오류 ... (바코드 안의 공백은 유효) */
const ITEM_ROW = new RegExp(
  `^(\\d+)\\t([^\\t]*)\\t([^\\t]+)\\t([^\\t]*)\\t([^\\t]*)\\t${NUM}\\t${NUM}\\t${NUM}\\t${NUM}\\t${NUM}(?:\\t|$)`
);

const toInt = s => parseInt(s.replace(/,/g, ''), 10);

/** 입고 잡을 기본 수량 = 발주 - 회송 - 입고 (음수면 0) */
export function defaultInboundQty(item) {
  return Math.max(0, item.order_qty - item.return_qty - item.received_qty);
}

/**
 * @returns {{ po: object|null, items: object[], missing: number }}
 *   missing: 발주 내역의 SKU종수보다 모자란 상품 수 (일부만 복사된 경우)
 */
export function parsePurchaseOrder(text) {
  let po = null;
  const items = [];
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim();
    const p = !po && PO_ROW.exec(line);
    if (p) {
      po = {
        ext_po_no: p[1], po_no: p[2], type: p[3], vendor: p[4], status: p[5],
        ordered_on: p[6], transport: p[7], expected_on: p[8],
        sku_count: toInt(p[9]), order_qty: toInt(p[10]), return_qty: toInt(p[11]), received_qty: toInt(p[12]),
      };
      continue;
    }
    const m = ITEM_ROW.exec(line);
    if (m) {
      items.push({
        key: `${items.length}_${m[1]}`,
        sku_id: m[1], ext_sku_id: m[2], barcode: m[3].trim(), product_name: m[4], status: m[5],
        order_qty: toInt(m[6]), return_qty: toInt(m[7]), received_qty: toInt(m[8]),
      });
    }
  }
  return { po, items, missing: po ? Math.max(0, po.sku_count - items.length) : 0 };
}

/** 바코드 전체 일치 우선, 없으면 뒷자리(3글자 이상) 일치. 대소문자 무시 */
export function findByBarcode(items, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return [];
  const exact = items.filter(i => i.barcode.toLowerCase() === q);
  if (exact.length > 0) return exact;
  return q.length >= 3 ? items.filter(i => i.barcode.toLowerCase().endsWith(q)) : [];
}

/** 인트라넷의 발주 상세 화면 주소 (사내망 전용). 외부 발주번호가 아니라 발주번호를 쓴다 */
export function purchaseOrderUrl(poNo) {
  return `https://inbound.coupang.com/purchaseOrder/item?purchaseOrderId=${encodeURIComponent(poNo)}`;
}
