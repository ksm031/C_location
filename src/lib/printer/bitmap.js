/**
 * 1비트 비트맵 — 라벨 렌더링과 프린터 드라이버 사이의 유일한 계약.
 *
 *   { widthDots, heightDots, rowBytes, data }
 *   data 는 행 우선, 행마다 바이트 정렬, 바이트 안에서는 MSB 가 왼쪽, 1 = 검정.
 *
 * 순수 함수만 둔다 (캔버스·블루투스 없음) → node --test 로 검증.
 */

/** 203dpi = 정확히 8 dots/mm */
export const DOTS_PER_MM = 8;

/** P50 / P50S 헤드 폭: 384 dots = 48mm (용지가 57mm 여도 인쇄 폭은 이만큼) */
export const HEAD_WIDTH_DOTS = 384;

export const rowBytesFor = (widthDots) => (widthDots + 7) >> 3;

export function createBitmap(widthDots, heightDots) {
  const rowBytes = rowBytesFor(widthDots);
  return { widthDots, heightDots, rowBytes, data: new Uint8Array(rowBytes * heightDots) };
}

export function getDot(bm, x, y) {
  if (x < 0 || y < 0 || x >= bm.widthDots || y >= bm.heightDots) return false;
  return (bm.data[y * bm.rowBytes + (x >> 3)] & (128 >> (x & 7))) !== 0;
}

export function setDot(bm, x, y) {
  if (x < 0 || y < 0 || x >= bm.widthDots || y >= bm.heightDots) return;
  bm.data[y * bm.rowBytes + (x >> 3)] |= 128 >> (x & 7);
}

/**
 * 캔버스 RGBA → 1비트.
 * 밝기(Rec.601)가 threshold 미만이고 투명하지 않으면 검정.
 * 글자 가장자리의 회색(안티앨리어싱)이 여기서 흑/백으로 갈린다.
 */
export function packRgba(rgba, width, height, threshold = 140) {
  const bm = createBitmap(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (rgba[p + 3] < 128) continue;
      const luma = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000;
      if (luma < threshold) bm.data[y * bm.rowBytes + (x >> 3)] |= 128 >> (x & 7);
    }
  }
  return bm;
}

/**
 * 시계 방향 90° 회전.
 *
 * 라벨은 용지 길이 방향으로 눕혀 그린다 (가로 = 용지 길이, 세로 = 헤드 폭 48mm).
 * 회전하면 눕힌 그림의 왼쪽 끝이 0번 행 = 가장 먼저 인쇄되는 쪽이 된다.
 */
export function rotateCW(bm) {
  const out = createBitmap(bm.heightDots, bm.widthDots);
  for (let y = 0; y < bm.heightDots; y++) {
    for (let x = 0; x < bm.widthDots; x++) {
      if (getDot(bm, x, y)) setDot(out, bm.heightDots - 1 - y, x);
    }
  }
  return out;
}

/**
 * 아래에 빈 행을 덧붙인다.
 * 이 프린터는 이송 명령이 듣지 않아, 용지를 더 내보내려면 흰 행을 인쇄시키는 수밖에 없다.
 */
export function appendBlankRows(bm, rows) {
  const extra = Math.max(0, Math.round(rows));
  if (extra === 0) return bm;
  const heightDots = bm.heightDots + extra;
  const data = new Uint8Array(bm.rowBytes * heightDots);
  data.set(bm.data, 0);
  return { widthDots: bm.widthDots, heightDots, rowBytes: bm.rowBytes, data };
}

/** 미리보기용: 1비트 → RGBA (검정/흰색) */
export function toRgba(bm) {
  const out = new Uint8ClampedArray(bm.widthDots * bm.heightDots * 4);
  for (let y = 0; y < bm.heightDots; y++) {
    for (let x = 0; x < bm.widthDots; x++) {
      const v = getDot(bm, x, y) ? 0 : 255;
      const p = (y * bm.widthDots + x) * 4;
      out[p] = out[p + 1] = out[p + 2] = v;
      out[p + 3] = 255;
    }
  }
  return out;
}
