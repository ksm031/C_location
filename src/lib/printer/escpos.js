/**
 * ESC/POS 래스터 인쇄 — Bixolon SPP-R200 시리즈 (명령 체계 이름은 BXL/POS).
 * 래스터(GS v 0)와 이송(ESC J) 명령은 PeriPage A6 도 같이 쓴다 (peripageProtocol.js).
 *
 * P50 과 달리 명령이 공개돼 있다 (제조사 Command Manual 의 "GS v 0 — Print raster bit image").
 * 그림 전체를 1비트 래스터로 보내고, 뒤 여백은 이송 명령으로 내보낸다.
 *
 * 순수 함수 + 쓰기 함수 하나만 받는 전송 루프 → node --test 로 검증.
 */

const ESC = 0x1b;
const GS  = 0x1d;

/**
 * 그림 명령 하나에 담는 행 수의 상한. 이보다 짧은 그림(스티커 한 장 = 240행)은 명령 하나로 간다.
 *
 * 예전에는 48행(6mm)씩 잘라 보냈는데, 실기기(SPP-R200III)에서 막대 바코드에 6mm 간격의
 * 가는 가로줄이 생겼다. 프린터가 명령 하나를 다 찍고 다음 명령을 기다리며 잠깐 멈췄다가
 * 다시 출발하는 자리로 **추정**한다 (간격이 띠 높이와 같다). 그래서 이음매가 생길 자리를 없앤다.
 *  - 넘쳐서 잃을 걱정: 블루투스 직렬(RFCOMM)은 흐름 제어가 있어 프린터가 받는 만큼만 간다
 *  - 상한 1024행(128mm): GS v 0 의 행 수는 16비트지만 기종마다 한도가 달라 넉넉히 낮게 잡았다.
 *    그보다 긴 연속 용지 라벨만 여러 명령으로 나뉜다
 */
export const BAND_ROWS = 1024;

/** ESC @ — 초기화 (앞선 작업이 남긴 설정을 지운다) */
export const cmdInit = () => Uint8Array.of(ESC, 0x40);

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

/**
 * FF — 라벨 모드에서 다음 라벨(틈)까지 내보낸다고 **추정**하는 명령. 실험용이다.
 * Bixolon 명령 매뉴얼에서 확인한 것은 "FF = 페이지 모드의 폼 피드"까지이고,
 * 라벨 모드에서의 동작은 실기기로 확인해야 한다 (THIRD_PARTY.md).
 */
export const cmdFormFeed = () => Uint8Array.of(0x0c);

/**
 * 여러 장을 찍을 때, 한 장을 보낸 뒤 다음 장을 보내기까지 띄우는 시간.
 *
 * 이 프린터는 받은 것을 되돌리는 방법이 확인되지 않았다 (버퍼를 비우는 명령 CAN · DLE DC4 는
 * 이 기종에서 듣는지 모른다). 그런데 PC 가 보내는 속도가 인쇄보다 빨라서, 50장을 한꺼번에 보내면
 * 취소를 눌렀을 때는 이미 다 프린터 안에 있다 (실기기에서 "취소가 안 된다"로 확인).
 * 그래서 앞 장이 다 나올 만큼 기다렸다가 다음 장을 보낸다 → 취소하면 보내던 장에서 멈춘다.
 *
 * 인쇄가 끝났다는 신호가 없어 시간은 **추정**이다: 사양의 최고 속도(100mm/s)의 절반으로 찍는다고 보고
 * 출발 · 정지 · 틈 찾기 몫을 더한다. 실제보다 길면 장 사이에 잠깐 쉬고(무해),
 * 짧으면 프린터 안에 몇 장이 쌓여 취소 뒤에도 그만큼 더 나온다.
 */
const PACE_MM_PER_SEC = 50;
const PACE_EXTRA_MS = 400;
const PACE_DOTS_PER_MM = 8;
export function sheetIntervalMs(rows, feedAfterDots = 0) {
  const mm = (Math.max(0, rows) + Math.max(0, feedAfterDots)) / PACE_DOTS_PER_MM;
  return Math.round((mm / PACE_MM_PER_SEC) * 1000) + PACE_EXTRA_MS;
}

/** 기다리다가 취소되면 바로 깨어나 그 이유로 실패한다 */
function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 라벨 한 장 → 보낼 조각들. 조각 하나하나가 완결된 명령이다.
 * @param {object} bitmap                 헤드 폭에 맞춘 1비트 그림
 * @param {object} opts
 * @param {number} opts.feedAfterDots     인쇄 뒤에 더 내보낼 길이 (절취 위치까지)
 * @param {'continuous'|'gap'} opts.paper 'gap' 이면 끝에 FF 를 붙여 다음 틈까지 가게 한다 (실험)
 */
export function buildEscPosJob(bitmap, { feedAfterDots = 0, paper = 'continuous' } = {}) {
  const chunks = [cmdInit()];
  for (let y = 0; y < bitmap.heightDots; y += BAND_ROWS) {
    chunks.push(cmdRasterBand(bitmap, y, Math.min(BAND_ROWS, bitmap.heightDots - y)));
  }
  const feed = cmdFeedDots(feedAfterDots);
  if (feed.length > 0) chunks.push(feed);
  if (paper === 'gap') chunks.push(cmdFormFeed());
  return chunks;
}

/**
 * 조각들을 차례로 보낸다.
 * 이 프린터는 인쇄가 끝났다는 신호를 보내지 않으므로, 다 보낸 것을 완료로 본다.
 *
 * @param {(bytes: Uint8Array) => Promise<void>} write  한 조각을 보내고, 받아들여지면 끝나는 함수
 * @param {object} bitmap
 * @param {object} opts
 * @param {number}      opts.copies
 * @param {number}      opts.feedAfterDots
 * @param {string}      opts.paper        'continuous' | 'gap' (buildEscPosJob 참고)
 * @param {AbortSignal} opts.signal       장과 장 사이에서만 멈춘다 (보내기 시작한 장은 이송까지 다 보낸다).
 *                                        이미 프린터로 넘어간 장은 여기서 되돌릴 수 없다
 * @param {function}    opts.onProgress   ({ phase: 'transfer' | 'printing', sent, total, copy })
 * @param {number}      opts.sheetIntervalMs  0 보다 크면 장과 장 사이를 이만큼 띄운다 (sheetIntervalMs() 참고)
 * @param {number|null} opts.lastSheetAt  앞선 작업의 마지막 장을 보낸 시각 — 작업이 바로 이어질 때도 띄우려고 받는다
 * @param {function}    opts.onSheetSent  (시각) 한 장을 다 보낼 때마다
 * @param {function}    opts.now · opts.sleep  시험에서 시계를 바꿔 끼우는 자리
 */
export async function sendEscPosJob(write, bitmap, {
  copies = 1, feedAfterDots = 0, paper = 'continuous', signal, onProgress,
  sheetIntervalMs: intervalMs = 0, lastSheetAt = null, onSheetSent, now = Date.now, sleep = sleepAbortable,
} = {}) {
  const chunks = buildEscPosJob(bitmap, { feedAfterDots, paper });
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const count = Math.max(1, Math.round(copies) || 1);
  let last = lastSheetAt;
  for (let copy = 1; copy <= count; copy++) {
    // 취소는 장과 장 사이에서만. 한 장을 보내다 말면 그림만 찍히고 뒤 이송(ESC J · FF)이 빠져서
    // 스티커 위치가 어긋난 채로 남는다.
    signal?.throwIfAborted();
    if (intervalMs > 0 && last != null) {
      const wait = last + intervalMs - now();
      if (wait > 0) {
        onProgress?.({ phase: 'printing', sent: total, total, copy: copy - 1 });
        await sleep(wait, signal);
      }
    }
    let sent = 0;
    for (const chunk of chunks) {
      await write(chunk);
      sent += chunk.length;
      onProgress?.({ phase: 'transfer', sent, total, copy });
    }
    last = now();
    onSheetSent?.(last);
  }
  return { acknowledged: true };
}
