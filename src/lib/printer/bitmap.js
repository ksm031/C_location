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
/** 검은 점이 있는 첫 행과 마지막 행. 빈 그림이면 null */
export function inkRows(bm) {
  const { rowBytes, heightDots, data } = bm;
  const hasInk = (y) => {
    for (let i = y * rowBytes, end = i + rowBytes; i < end; i++) if (data[i] !== 0) return true;
    return false;
  };
  let first = 0;
  while (first < heightDots && !hasInk(first)) first++;
  if (first === heightDots) return null;
  let last = heightDots - 1;
  while (!hasInk(last)) last--;
  return { first, last };
}

/** 그림을 세로로 옮긴 새 그림 (delta > 0 이면 아래로). 크기는 그대로, 밀려난 행은 버리고 빈 자리는 흰색 */
export function shiftRows(bm, delta) {
  const d = Math.round(delta) || 0;
  const out = createBitmap(bm.widthDots, bm.heightDots);
  const rows = bm.heightDots - Math.abs(d);
  if (rows <= 0) return out;
  const from = Math.max(0, -d) * bm.rowBytes;
  out.data.set(bm.data.subarray(from, from + rows * bm.rowBytes), Math.max(0, d) * bm.rowBytes);
  return out;
}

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

/**
 * 헤드 폭에 맞춰 놓는다. 그림이 헤드보다 좁으면 흰 여백을 붙여 헤드 폭으로 만든다.
 * 프린터는 항상 헤드 폭 전체를 한 줄로 받으므로, 좁은 용지가 헤드의 어느 쪽에 물리는지에 따라
 * 그림을 왼쪽·가운데·오른쪽에 둔다. 헤드보다 넓은 부분은 오른쪽을 잘라 낸다.
 *
 * @param {'left'|'center'|'right'} align
 */
export function placeOnHead(bm, headDots, align = 'center') {
  if (bm.widthDots === headDots) return bm;
  const out = createBitmap(headDots, bm.heightDots);
  const room = Math.max(0, headDots - bm.widthDots);
  const x0 = align === 'left' ? 0 : align === 'right' ? room : room >> 1;
  const w = Math.min(bm.widthDots, headDots);
  for (let y = 0; y < bm.heightDots; y++) {
    for (let x = 0; x < w; x++) if (getDot(bm, x, y)) setDot(out, x0 + x, y);
  }
  return out;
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
