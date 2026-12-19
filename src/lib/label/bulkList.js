/**
 * 여러 개 입력 — 바코드를 한 줄에 하나씩 적은 글 → 스티커를 뽑을 목록.
 *
 * 한 줄 = 바코드 하나. 바코드 뒤에 숫자가 따라오면 장수로 읽는다:
 *   WHKR10123895329 1          띄어쓰기 뒤의 숫자
 *   S0037578477819[탭]3         엑셀에서 복사한 줄 (칸이 탭으로 나뉜다)
 * 엑셀 줄은 칸 순서대로 바코드 · (장수) · 상품명 · 설명. 장수 칸은 없어도 된다.
 * 순수 함수만 둔다 → node --test 로 검증.
 */
import { MAX_LABEL_QTY } from './labelList.js';

/**
 * 목록에 둘 수 있는 가장 많은 가짓수 (잘못 붙여넣은 긴 글로 화면이 멈추지 않게).
 * 느린 PC 를 흉내 내(CPU 4배 느리게) 재 본 값: 500줄에서 글자 하나 입력 약 0.2초,
 * 인쇄를 누르고 첫 장이 나가기까지 약 5초. 1000줄은 각각 0.34초 · 6초로 입력이 굼떠진다.
 */
export const MAX_BULK_ITEMS = 500;

/** 장수로 읽는 숫자: 세 자리까지. 그보다 긴 숫자는 바코드 값일 수 있어 건드리지 않는다 */
const QTY = /^\d{1,3}$/;

/**
 * @returns {{ barcode: string, name: string, description: string, qty: number }[]}
 *          빈 줄은 뺀다. qty 는 적힌 그대로 (안 적었으면 1) — 한도에 맞추는 것은 addBulkItems 가 한다
 */
export function parseBulkLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => {
      const cells = line.split('\t').map(cell => cell.trim());
      let barcode = cells[0] ?? '';
      let qty = 1;
      let rest = cells.slice(1);
      if (rest.length > 0 && QTY.test(rest[0])) {
        // 바코드 [탭] 장수 [탭] 상품명 [탭] 설명
        qty = Number(rest[0]);
        rest = rest.slice(1);
      } else if (cells.length === 1) {
        // 탭 없이 "바코드 3" — 마지막 띄어쓰기 뒤가 숫자면 장수
        const m = barcode.match(/^(.*\S)\s+(\d{1,3})$/);
        if (m) { barcode = m[1]; qty = Number(m[2]); }
      }
      return { barcode, name: rest[0] ?? '', description: rest[1] ?? '', qty };
    })
    .filter(row => row.barcode);
}

/**
 * 적은 줄들을 목록에 더한다.
 *  - 줄에 적힌 장수만큼 넣는다 (안 적었으면 1장). 한 가지에 MAX_LABEL_QTY 장까지
 *  - 이미 있는 바코드면 줄을 늘리지 않고 장수를 더한다 (같은 것을 세 번 스캔 = 3장)
 *  - 이미 적어 둔 상품명·설명은 건드리지 않고, 비어 있을 때만 새로 온 값으로 채운다
 *
 * @param {{ barcode, name, description, qty }[]} items  지금 목록 (바꾸지 않는다)
 * @param {string} text
 * @returns {{ items: object[], added: number, repeated: number, dropped: number, capped: number }}
 *          added = 새로 생긴 줄, repeated = 이미 있어 장수만 올린 횟수, dropped = 가짓수 한도로 못 넣은 줄,
 *          capped = 장수 한도에 걸려 줄인 가짓수
 */
export function addBulkItems(items, text) {
  const next = (items ?? []).map(i => ({ ...i }));
  const byBarcode = new Map(next.map(i => [i.barcode, i]));
  let added = 0;
  let repeated = 0;
  let dropped = 0;
  const cappedCodes = new Set();
  for (const row of parseBulkLines(text)) {
    const found = byBarcode.get(row.barcode);
    if (found) {
      const want = (Math.round(Number(found.qty)) || 0) + row.qty;
      if (want > MAX_LABEL_QTY) cappedCodes.add(row.barcode);
      found.qty = Math.min(MAX_LABEL_QTY, want);
      if (!found.name) found.name = row.name;
      if (!found.description) found.description = row.description;
      repeated++;
    } else if (next.length >= MAX_BULK_ITEMS) {
      dropped++;
    } else {
      if (row.qty > MAX_LABEL_QTY) cappedCodes.add(row.barcode);
      const item = { ...row, qty: Math.min(MAX_LABEL_QTY, row.qty) };
      next.push(item);
      byBarcode.set(row.barcode, item);
      added++;
    }
  }
  return { items: next, added, repeated, dropped, capped: cappedCodes.size };
}
