import JsBarcode from 'jsbarcode';

/**
 * CODE128 막대 패턴 ('1' = 검정 모듈, '0' = 흰 모듈). 여백(quiet zone)은 포함하지 않는다.
 * 인코딩할 수 없는 값(한글 등)이면 null.
 *
 * SVG 로 그리지 않고 패턴만 받는 이유: 열전사는 막대 굵기가 dot 의 정수배여야
 * 스캔이 된다. 패턴을 받아 직접 3 dots 씩 칠하면 반올림으로 굵기가 흔들릴 일이 없다.
 */
export function code128Modules(value) {
  if (!value) return null;
  try {
    const out = {};
    JsBarcode(out, String(value), { format: 'CODE128' });
    const bits = (out.encodings ?? []).map(e => e.data).join('');
    return /^[01]+$/.test(bits) ? bits : null;
  } catch {
    return null;
  }
}

/** 열전사에서 안정적으로 읽히는 막대 굵기 (3 dots = 0.375mm) */
export const MODULE_DOTS = 3;
/** 좌우 여백: 규격상 최소 10 모듈 */
export const QUIET_MODULES = 10;

/** 여백 포함 바코드 길이 (dots) */
export function barcodeLengthDots(modules, moduleDots = MODULE_DOTS) {
  return (modules.length + QUIET_MODULES * 2) * moduleDots;
}
