/**
 * 바코드 인쇄 탭의 바코드 기호 (CODE 128 · CODE 93 · QR) — 무늬 만들기와 크기 정하기.
 * 캔버스를 쓰지 않는 순수 함수라 node --test 로 검증한다. 그리기는 renderBarcodeLabel.js.
 *
 * 열전사는 막대 굵기가 dot 의 정수배여야 스캔이 된다. 그래서 그림으로 줄이고 늘리지 않고
 * 무늬('1' = 검정 모듈)를 받아 모듈 하나를 dot 몇 개로 칠할지만 정한다.
 */
import JsBarcode from 'jsbarcode';
import { qrMatrix, QR_QUIET_MODULES } from './qr.js';

export const BARCODE_TYPES = [
  { id: 'code128', label: 'CODE 128' },
  { id: 'code93',  label: 'CODE 93' },
  { id: 'qr',      label: 'QR' },
];
export const DEFAULT_BARCODE_TYPE = 'code128';
export const barcodeTypeLabel = (id) => BARCODE_TYPES.find(t => t.id === id)?.label ?? id;

/** 1차원 바코드 좌우에 비워 둬야 하는 여백 (모듈 수, 규격상 최소 10) */
export const QUIET_MODULES = 10;
/**
 * 여백을 줄여서라도 막대를 굵게 찍을 때, 그래도 남겨야 하는 좌우 여백 (dots).
 * 스티커는 인쇄 폭보다 넓어서(50mm 스티커에 48mm) 가장자리 흰 부분이 여백 노릇을 해 준다.
 */
export const TIGHT_QUIET_DOTS = 2;
/** 좌우 여백이 이보다 좁으면(1.5mm) 스티커가 옆으로 밀릴 때 막대가 잘릴 수 있다고 알린다 */
const COMFORT_QUIET_DOTS = 12;
/** 모듈 굵기 (dots). 3 = 0.375mm 가 열전사에서 가장 안정적이고, 1 은 스캐너가 놓치기 쉽다 */
export const MAX_MODULE_DOTS = 3;
export const SAFE_MODULE_DOTS = 2;
/** 1차원 바코드 막대 높이 (dots) = 11mm */
export const BAR_HEIGHT_DOTS = 88;
/** QR 한 변(여백 포함)의 기본 한도 (dots). 값이 길어 이 안에 안 들어가면 인쇄 폭까지 쓴다 */
const QR_PREFERRED_DOTS = 260;
const QR_MAX_MODULE_DOTS = 7;
const QR_MIN_MODULE_DOTS = 2;

function encode(value, format) {
  try {
    const out = {};
    JsBarcode(out, value, { format });
    const bits = (out.encodings ?? []).map(e => e.data).join('');
    return /^[01]+$/.test(bits) ? bits : null;
  } catch {
    return null;   // 이 형식으로 담을 수 없는 글자 (한글 등)
  }
}

/**
 * 1차원 바코드 무늬 ('1' = 검정 모듈). 좌우 여백은 포함하지 않는다. 만들 수 없으면 null.
 *   code128 — 숫자가 이어지면 알아서 짧게 묶는다 (C 세트)
 *   code93  — 대문자·숫자·몇몇 기호는 그대로, 소문자 등은 확장(Full ASCII)으로
 */
export function barcodeModules(value, type) {
  const text = String(value ?? '');
  if (!text) return null;
  if (type === 'code128') return encode(text, 'CODE128');
  if (type === 'code93') return encode(text, 'CODE93') ?? encode(text, 'CODE93FullASCII');
  return null;
}

/**
 * 기호를 인쇄 폭 안에 어떻게 넣을지 정한다.
 *
 * @param {string} barcode     바코드 값
 * @param {string} type        'code128' | 'code93' | 'qr'
 * @param {number} widthDots   인쇄 폭 (8 dots/mm 기준)
 * @param {object} [limits]    높이가 정해진 용지에 맞출 때만 준다
 * @param {number} [limits.barHeightDots]     막대 높이
 * @param {number} [limits.qrMaxModuleDots]   QR 한 칸의 최대 크기
 * @param {number} [limits.dotsPerMm]         프린터 해상도. 기본 8 (203dpi), 12 면 304dpi
 * @returns null (값이 비었음)
 *        | { error }                                         이 종류·폭으로는 인쇄할 수 없다
 *        | { kind: '1d', bits, moduleDots, widthDots, heightDots, quietDots, moduleDeviceDots, warning? }
 *        | { kind: 'qr', rows, moduleDots, sizeDots, quietDots, moduleDeviceDots }
 *   widthDots/sizeDots 는 여백을 뺀 무늬 크기.
 *   크기는 모두 8 dots/mm 기준이다 (그리기 좌표와 같다). 굵기는 프린터의 실제 점(moduleDeviceDots)으로 정수가 되게
 *   정하므로, 해상도가 8 dots/mm 가 아니면 moduleDots 등은 소수가 된다 (304dpi 의 4점 = 2.67).
 */
export function planSymbol(barcode, type, widthDots, { barHeightDots = BAR_HEIGHT_DOTS, qrMaxModuleDots = QR_MAX_MODULE_DOTS, dotsPerMm = 8 } = {}) {
  const value = String(barcode ?? '').trim();
  if (!value) return null;
  const s = dotsPerMm / 8;                       // 실제 점 ÷ 기준 점
  const widthDev = Math.floor(widthDots * s);    // 아래 계산은 모두 프린터의 실제 점으로 한다
  const mm = (dev) => (dev / dotsPerMm).toFixed(3).replace(/\.?0+$/, '');

  if (type === 'qr') {
    const rows = qrMatrix(value);
    if (!rows) return { error: '이 값은 QR 로 만들 수 없습니다. 값이 너무 깁니다.' };
    const span = rows.length + QR_QUIET_MODULES * 2;
    const cap = Math.floor(Math.max(QR_MIN_MODULE_DOTS, Math.min(QR_MAX_MODULE_DOTS, Math.round(qrMaxModuleDots))) * s);
    const min = Math.ceil(QR_MIN_MODULE_DOTS * s);
    const fine = Math.ceil(3 * s);               // 이 크기(0.375mm)까지는 인쇄 폭을 다 써서라도 지킨다
    let m = Math.min(cap, Math.floor(Math.min(widthDev, QR_PREFERRED_DOTS * s) / span));
    if (m < fine) m = Math.min(fine, cap, Math.floor(widthDev / span));
    if (m < min) return { error: '값이 너무 길어 이 인쇄 폭에 QR 이 들어가지 않습니다. 값을 줄여 주세요.' };
    return { kind: 'qr', rows, moduleDots: m / s, sizeDots: rows.length * m / s, quietDots: QR_QUIET_MODULES * m / s, moduleDeviceDots: m };
  }

  const label = barcodeTypeLabel(type);
  const bits = barcodeModules(value, type);
  if (!bits) return { error: `이 값은 ${label} 로 만들 수 없습니다 (한글 등 담을 수 없는 글자). QR 을 써 주세요.` };
  // 막대 굵기는 dot 의 정수배만 된다 (1dot 다음은 2dot — 그 사이로 늘리면 막대마다 굵기가 달라져 못 읽는다).
  // 규격대로 좌우 여백(10모듈)을 두고 들어가는 가장 굵은 것을 고르되, 그게 0.25mm 에 못 미치면
  // 여백을 줄여서라도 0.25mm 로 찍는다: 가는 막대가 뭉개지는 쪽이 여백이 좁은 쪽보다 스캔에 훨씬 나쁘다.
  const max = Math.floor(MAX_MODULE_DOTS * s);
  const safe = Math.ceil(SAFE_MODULE_DOTS * s);
  const tight = Math.ceil(TIGHT_QUIET_DOTS * s);
  const fits = (n, dots) => n * dots + tight * 2 <= widthDev;
  let m = Math.min(max, Math.floor(widthDev / (bits.length + QUIET_MODULES * 2)));
  if (m < safe && fits(bits.length, safe)) m = safe;
  if (m < 1) return { error: `값이 너무 길어 ${label} 로는 이 인쇄 폭에 들어가지 않습니다. QR 을 쓰거나 값을 줄여 주세요.` };
  const barsDev = bits.length * m;
  const quietDev = Math.floor((widthDev - barsDev) / 2);
  const plan = {
    kind: '1d', bits, moduleDots: m / s, widthDots: barsDev / s, quietDots: quietDev / s,
    heightDots: Math.max(1, Math.round(barHeightDots)), moduleDeviceDots: m,
  };
  if (m < safe) {
    // 다른 종류로 바꾸면 굵게 찍을 수 있는지 알려준다 (CODE 93 이 같은 값을 더 짧게 담는 경우가 많다)
    const other = BARCODE_TYPES.find(t => t.id !== type && t.id !== 'qr');
    const otherBits = other ? barcodeModules(value, other.id) : null;
    const otherFits = otherBits && fits(otherBits.length, safe);
    plan.warning = `값이 길어 막대가 ${m === 1 ? '가장 ' : ''}가늘게(${mm(m)}mm) 찍힙니다. ${label} 로는 이 폭에서 더 굵게 찍을 자리가 없습니다. `
      + (otherFits ? `${other.label} 으로 바꾸면 ${safe === m * 2 ? '두 배' : '더'} 굵게 찍을 수 있고, QR 이 가장 안전합니다.` : '스캐너가 못 읽을 수 있으니 QR 을 권장합니다.');
  } else if (quietDev < COMFORT_QUIET_DOTS * s) {
    plan.warning = `막대를 굵게 찍으려고 양옆 여백을 ${(quietDev / dotsPerMm).toFixed(2).replace(/\.?0+$/, '')}mm 로 줄였습니다. 스티커가 옆으로 밀려 막대가 잘리거나 스캐너가 못 읽으면 QR 을 써 주세요.`;
  }
  return plan;
}
