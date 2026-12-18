/**
 * 여러 개 입력 — 바코드를 한 줄에 하나씩 적은 글 → 스티커를 뽑을 목록.
 *
 * 한 줄 = 바코드 하나. 엑셀에서 복사한 줄(칸이 탭으로 나뉜다)이면
 * 첫 칸을 바코드, 둘째 칸을 상품명, 셋째 칸을 설명으로 읽는다.
 * 순수 함수만 둔다 → node --test 로 검증.
 */
import { MAX_LABEL_QTY } from './labelList.js';

/** 목록에 둘 수 있는 가장 많은 가짓수 (잘못 붙여넣은 긴 글로 화면이 멈추지 않게) */
export const MAX_BULK_ITEMS = 200;

/** @returns {{ barcode: string, name: string, description: string }[]}  빈 줄은 뺀다 */
export function parseBulkLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => {
      const [barcode = '', name = '', description = ''] = line.split('\t').map(cell => cell.trim());
      return { barcode, name, description };
    })
    .filter(row => row.barcode);
}

/**
 * 적은 줄들을 목록에 더한다.
 *  - 이미 있는 바코드면 줄을 늘리지 않고 장수를 1 올린다 (같은 것을 세 번 스캔 = 3장)
 *  - 이미 적어 둔 상품명·설명은 건드리지 않고, 비어 있을 때만 새로 온 값으로 채운다
 *
 * @param {{ barcode, name, description, qty }[]} items  지금 목록 (바꾸지 않는다)
 * @param {string} text
 * @returns {{ items: object[], added: number, repeated: number, dropped: number }}
 *          added = 새로 생긴 줄, repeated = 이미 있어 장수만 올린 횟수, dropped = 가짓수 한도로 못 넣은 줄
 */
export function addBulkItems(items, text) {
  const next = (items ?? []).map(i => ({ ...i }));
  const byBarcode = new Map(next.map(i => [i.barcode, i]));
  let added = 0;
  let repeated = 0;
  let dropped = 0;
  for (const row of parseBulkLines(text)) {
    const found = byBarcode.get(row.barcode);
    if (found) {
      found.qty = Math.min(MAX_LABEL_QTY, (Math.round(Number(found.qty)) || 0) + 1);
      if (!found.name) found.name = row.name;
      if (!found.description) found.description = row.description;
      repeated++;
    } else if (next.length >= MAX_BULK_ITEMS) {
      dropped++;
    } else {
      const item = { ...row, qty: 1 };
      next.push(item);
      byBarcode.set(row.barcode, item);
      added++;
    }
  }
  return { items: next, added, repeated, dropped };
}
