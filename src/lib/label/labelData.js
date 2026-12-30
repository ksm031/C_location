import { compareLocation, REASON_STYLE, qtyKindSuffix } from '../utils.js';

// 오류보고(누락·초과)는 한 토트에 둘이 섞이기도 하므로 딱지는 '진열오류' 하나로 쓰고,
// 부족인지 남는지는 상품마다 수량 옆에 적는다.
const KIND_LABEL = {
  STOCK_CHECK:  '재고조사',
  SHORTAGE:     '진열오류',
  OVERAGE:      '진열오류',
  TOTE_INBOUND: '입고토트',
};

const p2 = (n) => String(n).padStart(2, '0');

/** "MM.DD HH:mm" (로컬 시각) — 라벨은 좁아서 초는 뺀다 */
function shortDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d)) return '';
  return `${p2(d.getMonth() + 1)}.${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/**
 * 라벨에서 "찾는 상품이 진열된 칸"을 표시하는 방식. 첫 번째가 기본.
 * 점이 기본이다: 과하지 않게 자리만 알려 준다 (사용자 결정).
 */
export const MATCH_MARKS = [
  { id: 'dot',    label: '점(●) 찍기' },
  { id: 'qty',    label: '수량 적기' },
  { id: 'invert', label: '셀 번호 반전' },
  { id: 'none',   label: '표시 안 함' },
];
export const DEFAULT_MATCH_MARK = MATCH_MARKS[0].id;

/**
 * 로케이션의 진열 내역에서 찾는 상품만 모은다 (앱 상세 화면의 "N개 일치" 와 같은 규칙).
 * @param {Set<string>} targets  찾는 상품의 바코드
 * @returns {{ qty, tails: string[] }|null}  tails = 일치한 상품들의 바코드 뒤 세 자리. 없으면 null
 */
function matchIn(items, targets) {
  const hits = (items ?? []).filter(i => targets.has(String(i?.barcode ?? '').trim()));
  if (hits.length === 0) return null;
  return {
    qty:   hits.reduce((n, i) => n + (i.display_qty ?? 1), 0),
    tails: [...new Set(hits.map(i => String(i.barcode).trim()))].map(b => b.slice(-3)),
  };
}

/**
 * 표시할 글자 후보 — 자리가 넉넉할 때 쓸 것부터.
 * 찾는 상품이 여러 종이면 어느 상품인지도 적는다: '890 4개', 한 칸에 여러 종이면 '2종 7개'. 좁으면 수량만.
 */
export function matchTexts(match, productCount) {
  const qty = `${match.qty}개`;
  if (productCount <= 1) return [qty];
  return [`${match.tails.length > 1 ? `${match.tails.length}종` : match.tails[0]} ${qty}`, qty];
}

/**
 * 등록 건 하나 → 라벨에 찍을 내용 (그리기와 분리된 순수 데이터).
 *
 * @param {object}  analysis             analyses 행
 * @param {object}  checks               { [location_code]: { result } }
 * @param {object}  opts
 * @param {boolean} opts.onlyUnchecked   아직 확인하지 않은 로케이션만 (기본)
 * @param {Set<string>} opts.excluded    인쇄할 때 사람이 뺀 로케이션 코드
 */
export function buildLabelData(analysis, checks = {}, { onlyUnchecked = true, excluded = new Set() } = {}) {
  const a = analysis ?? {};

  // 찾는 상품: 초과 등록 항목 + 토트에 남은 전산재고, 바코드 기준 중복 제거 (상세 화면과 같은 규칙)
  const seen = new Set();
  const products = [];
  // 수량은 찾는 사람이 읽는 말로 적는다:
  //   초과 항목(overage_items)           → 'N개 남음'  (실물이 전산보다 많다)
  //   토트에 남은 전산재고(누락)          → 'N개 부족'  (전산에는 있는데 실물이 없다)
  //   재고조사 수기 등록                  → 등록할 때 고른 대로 'N개 부족' / 'N개 남음', 안 골랐으면 'N개'
  const isStock = a.reason === 'STOCK_CHECK';
  const sources = [
    ...(a.overage_items ?? []).map(item => ({ item, qty: item?.qty ?? item?.sys_qty, suffix: ' 남음' })),
    ...(a.tote_remaining_items ?? []).map(item => ({ item, qty: item?.sys_qty ?? item?.qty, suffix: isStock ? qtyKindSuffix(item) : ' 부족' })),
  ];
  for (const { item, qty, suffix } of sources) {
    const barcode = String(item?.barcode ?? '').trim();
    if (!barcode || seen.has(barcode)) continue;
    seen.add(barcode);
    products.push({
      barcode,
      name: String(item.product_name ?? '').trim(),
      qty:  qty ?? null,
      qtyText: qty != null ? `${qty}개${suffix}` : '',
    });
  }

  // 같은 로케이션이 두 번 들어 있으면 진열 내역을 합쳐서 본다
  const itemsAt = {};
  for (const l of a.locations ?? []) {
    if (l.location_code) (itemsAt[l.location_code] ??= []).push(...(l.items ?? []));
  }

  const allCodes = [...new Set((a.locations ?? []).map(l => l.location_code).filter(Boolean))]
    .sort(compareLocation);
  const unchecked = allCodes.filter(code => !checks?.[code]);
  const codes = onlyUnchecked ? unchecked : allCodes;

  const candidates = codes.map(code => ({ code, short: code.replace(/^66-/, ''), match: matchIn(itemsAt[code], seen) }));
  const locations = candidates.filter(l => !excluded.has(l.code));

  return {
    kind:      KIND_LABEL[a.reason] ?? REASON_STYLE[a.reason]?.label ?? '',
    toteId:    a.tote_id ?? null,
    products,
    candidates,                                                  // 빼기 전의 로케이션 (고르는 화면용)
    excludedLocations: candidates.length - locations.length,
    locations,                                                   // match = 찾는 상품이 진열된 칸이면 { qty, tails }
    matchedLocations: locations.filter(l => l.match).length,
    totalLocations:     allCodes.length,
    uncheckedLocations: unchecked.length,
    onlyUnchecked,
    date: shortDate(a.reported_at ?? a.created_at),
    // 신고자: 오류보고의 작업자(상세 화면과 같은 기준). 재고조사처럼 없으면 등록자.
    by:   a.worker ?? a.created_by ?? '',
  };
}

/**
 * 로케이션 코드를 단계별로 쪼갠다: [구역, 라인, 번호, 베이, 셀]
 *   66-32A10-43-501 → ['32', 'A', '10', '43', '501']
 * 형식이 다르면(수기 입력 등) null.
 */
export function splitLocation(code) {
  const segs = String(code ?? '').replace(/^66-/, '').toUpperCase().split('-');
  if (segs.length !== 3) return null;
  const m = /^(\d+)([A-Z]+)(\d+)$/.exec(segs[0]);
  if (!m) return null;
  return [m[1], m[2], m[3], segs[1], segs[2]];
}

/**
 * 연속된 로케이션에서 앞 단계가 같으면 생략하고, 바뀐 단계부터만 보여주기 위한 계산.
 *
 *   32A10 43 501
 *            502      ← 베이까지 같음: 셀만
 *         44 301      ← 존 같음: 베이부터
 *      11 24 505      ← 번호가 바뀜
 *     B11 55 301      ← 라인이 바뀜
 *   33C12 33 601      ← 구역이 바뀜: 전부
 *
 * 통으로 이어 적으면 존이 바뀌는 순간을 놓치기 쉬워서, 바뀔 때만 앞부분이 나타나게 한다.
 *
 * @param {string[]} codes 정렬된 로케이션 코드
 * @returns {{ code, parts: string[]|null, from: number }[]}
 *   from = 처음으로 달라진 단계 (0 구역 · 1 라인 · 2 번호 · 3 베이 · 4 셀). 이 단계부터 표시.
 *   parts 가 null 이면 형식 밖의 코드 — 통째로 표시.
 */
export function groupLocations(codes = []) {
  let prev = null;
  return codes.map((code) => {
    const parts = splitLocation(code);
    if (!parts) { prev = null; return { code, parts: null, from: 0 }; }
    let from = 0;
    if (prev) {
      while (from < parts.length - 1 && parts[from] === prev[from]) from++;
    }
    prev = parts;
    return { code, parts, from };
  });
}
