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
 * @param {number} widthDots   인쇄 폭 (dots)
 * @param {object} [limits]    높이가 정해진 용지에 맞출 때만 준다
 * @param {number} [limits.barHeightDots]     막대 높이
 * @param {number} [limits.qrMaxModuleDots]   QR 한 칸의 최대 크기
 * @returns null (값이 비었음)
 *        | { error }                                         이 종류·폭으로는 인쇄할 수 없다
 *        | { kind: '1d', bits, moduleDots, widthDots, heightDots, warning? }
 *        | { kind: 'qr', rows, moduleDots, sizeDots, quietDots }
 *   widthDots/sizeDots 는 여백을 뺀 무늬 크기.
 */
export function planSymbol(barcode, type, widthDots, { barHeightDots = BAR_HEIGHT_DOTS, qrMaxModuleDots = QR_MAX_MODULE_DOTS } = {}) {
  const value = String(barcode ?? '').trim();
  if (!value) return null;

  if (type === 'qr') {
    const rows = qrMatrix(value);
    if (!rows) return { error: '이 값은 QR 로 만들 수 없습니다. 값이 너무 깁니다.' };
    const span = rows.length + QR_QUIET_MODULES * 2;
    const cap = Math.max(QR_MIN_MODULE_DOTS, Math.min(QR_MAX_MODULE_DOTS, Math.round(qrMaxModuleDots)));
    let moduleDots = Math.min(cap, Math.floor(Math.min(widthDots, QR_PREFERRED_DOTS) / span));
    if (moduleDots < 3) moduleDots = Math.min(3, cap, Math.floor(widthDots / span));
    if (moduleDots < QR_MIN_MODULE_DOTS) return { error: '값이 너무 길어 이 인쇄 폭에 QR 이 들어가지 않습니다. 값을 줄여 주세요.' };
    return { kind: 'qr', rows, moduleDots, sizeDots: rows.length * moduleDots, quietDots: QR_QUIET_MODULES * moduleDots };
  }

  const label = barcodeTypeLabel(type);
  const bits = barcodeModules(value, type);
  if (!bits) return { error: `이 값은 ${label} 로 만들 수 없습니다 (한글 등 담을 수 없는 글자). QR 을 써 주세요.` };
  const span = bits.length + QUIET_MODULES * 2;
  const moduleDots = Math.min(MAX_MODULE_DOTS, Math.floor(widthDots / span));
  if (moduleDots < 1) return { error: `값이 너무 길어 ${label} 로는 이 인쇄 폭에 들어가지 않습니다. QR 을 쓰거나 값을 줄여 주세요.` };
  const plan = { kind: '1d', bits, moduleDots, widthDots: bits.length * moduleDots, heightDots: Math.max(1, Math.round(barHeightDots)) };
  if (moduleDots < SAFE_MODULE_DOTS) {
    plan.warning = '값이 길어 막대가 가장 가늘게(0.125mm) 찍힙니다. 스캐너가 못 읽을 수 있으니 QR 을 권장합니다.';
  }
  return plan;
}
