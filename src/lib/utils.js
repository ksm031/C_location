/** UTC ISO → KST "MM.DD HH:mm:ss" */
export function cardDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d)) return dateStr;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${mm}.${dd} ${hh}:${mi}:${ss}`;
}

/**
 * 진열존 코드 정렬 예외
 *   key   = 실제 코드의 존 부분 (숫자+알파벳, 뒤 번호 제외)
 *   value = 정렬에 쓸 알파벳
 *
 * '￿' 는 문자열 비교에서 같은 알파벳 뒤에 오게 만드는 꼬리표.
 *   'A' < 'A￿' < 'B'  →  42A* 전부 다음, 42B* 앞
 *
 * 42MD: 코드는 MD 지만 실물은 42A 구역 → 42A 와 42B 사이
 * 42HV: 코드는 HV 지만 실물은 42E 구역 → 42E 와 42F 사이
 */
const ZONE_SORT_ALIAS = {
  '42MD': 'A￿',
  '42HV': 'E￿',
};

/** 숫자 문자열을 자릿수 맞춰 0 패딩 (문자열 비교로 숫자 정렬) */
const pad = (n) => String(n ?? '').padStart(6, '0');

/**
 * 진열존 코드를 정렬용 키로 변환. 이 키끼리는 단순 문자열 비교로 정렬한다.
 * 예: 66-42MD11-49-402 → "0042|A￿|000011|000049|000402"
 */
export function locationSortKey(code) {
  if (!code) return '';
  const segs = String(code).replace(/^66-/, '').split('-');
  const zone = segs[0] ?? '';

  // 존 = 숫자(구역) + 알파벳(라인) + 숫자(번호)
  const m = /^(\d*)([A-Za-z]*)(\d*)$/.exec(zone);
  const head = m
    ? (() => {
        const [, area, rawLetters, num] = m;
        const letters = rawLetters.toUpperCase();
        const sortLetters = ZONE_SORT_ALIAS[`${area}${letters}`] ?? letters;
        // 글자 수가 달라도 알파벳 순이 유지되도록 공백(모든 대문자보다 작음)으로 폭 고정
        // 'A   ' < 'AB  ' < 'A￿  ' < 'B   '
        return `${area.padStart(4, '0')}|${sortLetters.padEnd(4, ' ')}|${pad(num)}`;
      })()
    : zone; // 형식이 다르면 원본 그대로 (수기 입력 진열존 등)

  const rest = segs.slice(1)
    .map(s => (/^\d+$/.test(s) ? pad(s) : s))
    .join('|');

  return rest ? `${head}|${rest}` : head;
}

/** 진열존 코드 비교자 (Array.prototype.sort 에 그대로 사용) */
export function compareLocation(a, b) {
  const ka = locationSortKey(a);
  const kb = locationSortKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

/**
 * '없음'으로 확인된 로케이션을 제외한 목록.
 * 이미 없다고 확인한 곳은 다음 후보에서 빠져야 하므로 대표 로케이션/정렬에서 제외한다.
 * 전부 '없음'이면 표시할 게 없어지므로 원본을 그대로 돌려준다.
 *
 * @param {Array}  locations - [{ location_code, ... }]
 * @param {object} checks    - { [location_code]: { result } }
 */
export function activeLocations(locations = [], checks = {}) {
  const alive = locations.filter(l => checks?.[l.location_code]?.result !== 'not_found');
  return alive.length > 0 ? alive : locations;
}

/** '없음' 제외 후 가장 빠른 로케이션 코드 (카드 대표 표기 · 목록 정렬 기준) */
export function primaryLocationCode(locations = [], checks = {}) {
  let best = null;
  for (const l of activeLocations(locations, checks)) {
    if (best === null || compareLocation(l.location_code, best) < 0) best = l.location_code;
  }
  return best ?? '';
}

/**
 * 로케이션 체크 결과 상태
 *   'found'    - 하나라도 발견 → 성공 (초록)
 *   'missing'  - 전부 확인했지만 못 찾음 → 실패 (빨강)
 *   'progress' - 아직 확인 중
 *   'none'     - 로케이션 정보 없음
 *
 * '찾아서 완료' 와 '못 찾아서 완료' 는 결과가 정반대이므로 색으로 구분한다.
 */
export function checkOutcome(locations = [], checks = {}) {
  const total = locations.length;
  if (total === 0) return 'none';
  const done  = locations.filter(l => checks?.[l.location_code]).length;
  const found = locations.filter(l => checks?.[l.location_code]?.result === 'found').length;
  if (found > 0)      return 'found';
  if (done === total) return 'missing';
  return 'progress';
}

/** 결과 상태별 색 (카드 배경 · 진행바 · 배지) */
export const OUTCOME_STYLE = {
  found:    { bg: 'bg-green-50', bar: 'bg-green-500', badge: 'bg-green-500 text-white', text: 'text-green-600' },
  missing:  { bg: 'bg-red-50',   bar: 'bg-red-400',   badge: 'bg-red-500 text-white',   text: 'text-red-600'   },
  progress: { bg: 'bg-white',    bar: 'bg-slate-400', badge: '',                        text: 'text-slate-600' },
  none:     { bg: 'bg-white',    bar: 'bg-slate-400', badge: '',                        text: 'text-slate-600' },
};

/**
 * 로컬 기준 날짜 키 "YYYY-MM-DD"
 * toISOString() 은 UTC 라 KST 00~09시에 전날 날짜가 나온다.
 * 초기화 임계값(로컬 8시)과 어긋나 하루 두 번 삭제되는 원인이었다.
 */
export function localDateKey(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 날짜 문자열 → ISO. 파싱 불가면 null (RangeError 로 저장이 멈추는 것 방지) */
export function toIsoOrNull(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export const REASON_STYLE = {
  SHORTAGE: {
    accent:     'border-l-blue-400',   // 카드 좌측 4px 유형 표시
    badge:      'bg-blue-100 text-blue-700',
    countColor: 'text-blue-600',
    label:      'SHORTAGE',
  },
  OVERAGE: {
    accent:     'border-l-yellow-400',
    badge:      'bg-yellow-100 text-yellow-700',
    countColor: 'text-yellow-600',
    label:      'OVERAGE',
  },
  // 입고 토트 상세로 등록한 건 — 초과/누락 유형이 아니므로 중립색
  TOTE_INBOUND: {
    accent:     'border-l-slate-400',
    badge:      'bg-slate-100 text-slate-600',
    countColor: 'text-slate-600',
    label:      '입고토트',
  },
  // 재고조사 — 오류보고가 아니라 특정 상품을 지정 로케이션에서 확인하는 건
  STOCK_CHECK: {
    accent:     'border-l-emerald-400',
    badge:      'bg-emerald-100 text-emerald-700',
    countColor: 'text-emerald-600',
    label:      '재고조사',
  },
};

/**
 * 재고조사 수량의 뜻. 등록할 때 고른 값이 대상 상품 항목(tote_remaining_items[].qty_kind)에 들어 있다.
 *   'short' = 부족 (전산보다 실물이 적다) · 'over' = 남음 (실물이 더 많다) · 없으면 구분 없이 등록한 건
 */
export const QTY_KIND_LABEL = { short: '부족', over: '남음' };

/** 수량 뒤에 붙일 말: ' 부족' | ' 남음' | '' */
export function qtyKindSuffix(item) {
  const label = QTY_KIND_LABEL[item?.qty_kind];
  return label ? ` ${label}` : '';
}

/** 재고조사 건의 수량 표기: '3개 부족' | '3개 남음' | '3개' | '' (수량 미지정) */
export function stockQtyText(a) {
  if (a?.sys_qty == null) return '';
  return `${a.sys_qty}개${qtyKindSuffix((a.tote_remaining_items ?? [])[0])}`;
}

/** 토트 메모 키 — 재고조사는 토트가 없으므로 보고번호로 대신한다 */
export function memoKeyOf(a) {
  return a?.tote_id ?? a?.report_id ?? null;
}

/**
 * 진열 로케이션 코드 패턴
 *   [66-] + 존(구역 2자리 + 라인 알파벳 1~3 + 번호) + 베이 + 셀(1~3자리)
 *   예: 66-42C7-62-201 · 42HV5-6-404 · 66-33C11-65-601 · 66-03CS1-38-101 · 66-03C6-79-1
 * 토트 바코드(66-RCRT60-19-421)는 존이 숫자로 시작하지 않아 걸리지 않는다.
 * 앞뒤가 영숫자·하이픈이면 더 긴 문자열의 일부이므로 제외한다.
 */
const LOCATION_RE = /(?<![A-Za-z0-9-])(?:66-)?(\d{2}[A-Za-z]{1,3}\d{1,3}-\d{1,3}-\d{1,3})(?![A-Za-z0-9])/g;

/**
 * 잡다한 텍스트에서 로케이션 코드만 뽑아낸다.
 * 66- 접두어가 없으면 붙이고 대문자로 맞춘 뒤, 처음 나온 순서대로 중복 제거.
 * @param {string} text
 * @returns {string[]}
 */
export function extractLocationCodes(text) {
  if (!text) return [];
  const seen = new Set();
  const out = [];
  for (const m of String(text).matchAll(LOCATION_RE)) {
    const code = `66-${m[1].toUpperCase()}`;
    if (!seen.has(code)) { seen.add(code); out.push(code); }
  }
  return out;
}

/**
 * WMS 진열 문제 조회 URL (토트 기준, 오늘부터 7일 전까지)
 *   inbound.coupang.com 의 '진열 문제' 목록 조회 주소를 그대로 따른다.
 *   사내망에서만 열린다.
 */
export function wmsProblemUrl(toteId, now = new Date()) {
  const start = new Date(now);
  start.setDate(start.getDate() - 7);
  const q = new URLSearchParams({
    page:        '0',
    sourceType:  '',
    stowType:    'RECEIVING',
    cartBarcode: toteId ?? '',
    status:      '',
    problemType: '',
    end:         localDateKey(now),
    start:       localDateKey(start),
  });
  return `https://inbound.coupang.com/stowing/problem/paging?${q}`;
}
