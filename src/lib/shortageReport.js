import { checkOutcome } from './utils.js';

/** 이 기능을 쓸 수 있는 사용자 (닉네임 기준) */
const SHORTAGE_COPY_USERS = ['김승민'];
export const canCopyShortage = (user) => SHORTAGE_COPY_USERS.includes(user?.nickname);

/**
 * 근무일이 바뀌는 시각.
 * 근무가 18시~다음날 05시라 자정을 넘겨도 출근한 날짜로 적어야 한다.
 * 마감이 늦어질 수 있어 05시가 아니라 일일 초기화와 같은 08시로 둔다.
 */
const WORKDAY_START_HOUR = 8;

/** 근무일 "YYYY/MM/DD" */
export function workDate(now = new Date()) {
  const d = new Date(now);
  if (d.getHours() < WORKDAY_START_HOUR) d.setDate(d.getDate() - 1);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())}`;
}

/**
 * 부족(SHORTAGE) 건의 엑셀 기입용 행 (탭 구분, 상품이 여러 종이면 여러 줄)
 *   찾음    → 진열자 과실: 미진열 / Stow / 진열자
 *   못 찾음 → 입고자 과실: 과입고 / Rcv  / (빈칸) / 입고자
 * @returns {{ outcome: 'found'|'missing', text: string, rows: number, person: string } | null}
 *   아직 결과가 안 나왔으면 null
 */
export function shortageReport(analysis, checks, nickname, now = new Date()) {
  const locs = analysis.locations ?? [];
  const outcome = checkOutcome(locs, checks);
  if (outcome !== 'found' && outcome !== 'missing') return null;

  // 진열자가 여러 명이면 실제로 찾은 로케이션의 진열자가 대상이다
  const foundWorkers = [...new Set(
    locs.filter(l => checks[l.location_code]?.result === 'found')
      .flatMap(l => (l.items ?? []).map(i => i.display_worker)).filter(Boolean)
  )];
  const person = outcome === 'found'
    ? (foundWorkers.join(', ') || (analysis.worker ?? ''))
    : (analysis.inbound_worker ?? '');

  // 같은 바코드는 한 줄로 합친다
  const qtyByBarcode = new Map();
  for (const i of analysis.tote_remaining_items ?? []) {
    if (!i.barcode) continue;
    const prev = qtyByBarcode.get(i.barcode);
    qtyByBarcode.set(i.barcode, i.sys_qty == null ? (prev ?? null) : (prev ?? 0) + i.sys_qty);
  }
  const products = qtyByBarcode.size > 0 ? [...qtyByBarcode] : [['', analysis.sys_qty]];

  const lines = products.map(([barcode, qty]) => [
    workDate(now), nickname, 'NYS', 'Shortage',
    outcome === 'found' ? '미진열' : '과입고',
    analysis.tote_id ?? '', barcode, qty ?? '',
    ...(outcome === 'found'
      ? ['66-PRB0-1-2 진열', 'Stow', person]
      : ['수량 부족', 'Rcv', '', person]),
  ].join('\t'));

  return { outcome, text: lines.join('\n'), rows: lines.length, person };
}
