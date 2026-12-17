/**
 * 붙여넣은 인트라넷 페이지 → 바코드 스티커를 뽑을 상품 목록.
 * 페이지 읽기는 lib/parser.js 가 한다 (진열작업 오류보고 상세 · 입고 토트 상세).
 * 여기서는 그 결과에서 "상품명 · 바코드 · 수량" 목록만 골라낸다.
 *
 * 한 페이지에 목록이 여러 개 있어서(남은 전산재고, 토트 내역, …) 어느 것을 뽑을지 고를 수 있게
 * 목록마다 따로 돌려준다. 순수 함수만 둔다 → node --test 로 검증.
 */
import { parseText } from '../parser.js';

/** 한 상품에 뽑을 수 있는 가장 많은 장수 */
export const MAX_LABEL_QTY = 50;

/** 목록의 종류. 앞에 있는 것일수록 먼저 고른다 (바코드를 다시 붙일 일이 많은 순서) */
const SOURCES = [
  { id: 'remaining', label: '토트에 남은 전산재고', pick: r => (r.tote_remaining_items ?? []).map(i => [i, i.sys_qty ?? i.qty]) },
  { id: 'tote',      label: '토트 내역',            pick: r => (r.stock_items ?? []).map(i => [i, i.qty]) },
  { id: 'displayed', label: '진열 내역',            pick: r => (r.locations ?? []).flatMap(l => (l.items ?? []).map(i => [i, i.display_qty])) },
  { id: 'overage',   label: '실물만 남은 재고',     pick: r => (r.overage_items ?? []).map(i => [i, i.qty]) },
];

const clampQty = (n) => Math.max(0, Math.min(MAX_LABEL_QTY, Math.round(Number(n)) || 0));

/** 같은 바코드는 한 줄로 모으고 수량을 더한다 (처음 나온 순서 유지). 수량을 모르면 1장 */
function mergeItems(pairs) {
  const byBarcode = new Map();
  for (const [item, qty] of pairs) {
    const barcode = String(item?.barcode ?? '').trim();
    if (!barcode) continue;
    const n = qty == null ? 1 : clampQty(qty);
    const found = byBarcode.get(barcode);
    if (found) {
      found.qty = clampQty(found.qty + n);
      if (!found.name) found.name = String(item.product_name ?? '').trim();
    } else {
      byBarcode.set(barcode, { barcode, name: String(item.product_name ?? '').trim(), qty: n });
    }
  }
  return [...byBarcode.values()];
}

/**
 * @param {string} text  인트라넷 페이지에서 복사한 글
 * @returns {{
 *   title: string,                      '토트 66-RCRT…' | '토트 3개'
 *   sources: { id, label, items: { barcode, name, qty }[] }[],   상품이 있는 목록만
 *   error?: string                      읽지 못했을 때 (sources 는 빈 배열)
 * }}
 */
export function labelListFromText(text) {
  const { reports = [], errors = [] } = parseText(text ?? '');
  const sources = SOURCES
    .map(({ id, label, pick }) => ({ id, label, items: mergeItems(reports.flatMap(pick)) }))
    .filter(s => s.items.length > 0);

  if (sources.length === 0) {
    return {
      title: '',
      sources: [],
      error: reports.length > 0
        ? '페이지는 읽었지만 상품 목록이 비어 있습니다.'
        : (errors[0] ?? '상품 목록을 찾지 못했습니다. 진열작업 오류보고 상세 또는 입고 토트 상세 페이지 전체를 복사했는지 확인해 주세요.'),
    };
  }
  const totes = [...new Set(reports.map(r => r.tote_id).filter(Boolean))];
  const title = totes.length === 1 ? `토트 ${totes[0]}` : totes.length > 1 ? `토트 ${totes.length}개` : '';
  return { title, sources };
}

/** 목록의 합계: 뽑을 상품 종류 수와 전체 장수 (0장인 줄은 뺀다) */
export function labelListTotals(items) {
  const active = (items ?? []).filter(i => clampQty(i.qty) > 0);
  return { kinds: active.length, sheets: active.reduce((n, i) => n + clampQty(i.qty), 0) };
}

/** 수량 입력값 다듬기 (빈 칸·범위 밖 → 0~MAX) */
export const normalizeLabelQty = clampQty;
