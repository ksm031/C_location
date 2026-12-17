/**
 * ESC/POS 표준 명령 가운데 이 앱이 쓰는 두 가지 — 래스터 그림과 용지 이송.
 * PeriPage A6 가 그림을 이 형식으로 받는다 (peripageProtocol.js).
 *
 * 순수 함수만 둔다 → node --test 로 검증.
 */

const ESC = 0x1b;
const GS  = 0x1d;

/**
 * GS v 0 m xL xH yL yH d… — 래스터 비트 이미지.
 * m=0(등배), x = 한 행의 바이트 수, y = 행 수. 데이터는 행 우선 · MSB 가 왼쪽 · 1 = 검정으로
 * 우리 비트맵 형식과 같아서 그대로 붙인다.
 */
export function cmdRasterBand(bitmap, y0, rows) {
  const { rowBytes } = bitmap;
  const out = new Uint8Array(8 + rowBytes * rows);
  out.set([GS, 0x76, 0x30, 0x00, rowBytes & 0xff, rowBytes >> 8, rows & 0xff, rows >> 8]);
  out.set(bitmap.data.subarray(y0 * rowBytes, (y0 + rows) * rowBytes), 8);
  return out;
}

/** ESC J n — n dots 만큼 용지를 내보낸다 (한 번에 255 까지라 나눠 보낸다) */
export function cmdFeedDots(dots) {
  let left = Math.max(0, Math.round(dots));
  const out = [];
  while (left > 0) {
    const n = Math.min(255, left);
    out.push(ESC, 0x4a, n);
    left -= n;
  }
  return Uint8Array.from(out);
}
