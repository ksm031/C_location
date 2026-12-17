import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflate } from 'pako';
import {
  createBitmap, setDot, packRgba, appendBlankRows, rowBytesFor,
} from '../src/lib/printer/bitmap.js';
import { inkRows, shiftRows } from '../src/lib/printer/bitmap.js';
import {
  encodeRaster, buildJob, chunkBytes, readGrant, isDoneReply, decodeBattery,
  printDurationMs, CHUNK_SIZE,
} from '../src/lib/printer/p50Protocol.js';
import { P50Session, CreditWindow } from '../src/lib/printer/p50Session.js';

const hex = (bytes) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ');

/* ── 비트맵 ── */
test('packRgba: MSB 가 왼쪽, 어두운 불투명 픽셀만 검정', () => {
  // 3x1: 검정 · 흰색 · 투명한 검정
  const rgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0]);
  const bm = packRgba(rgba, 3, 1);
  assert.equal(bm.rowBytes, 1);
  assert.equal(bm.data[0], 0b1000_0000);
});

test('rowBytesFor: 폭이 8의 배수가 아니면 올림', () => {
  assert.deepEqual([383, 384, 385].map(rowBytesFor), [48, 48, 49]);
});

test('appendBlankRows: 흰 행만 늘어난다', () => {
  const bm = createBitmap(16, 2);
  bm.data.fill(0xff);
  const out = appendBlankRows(bm, 3);
  assert.equal(out.heightDots, 5);
  assert.deepEqual([...out.data], [255, 255, 255, 255, 0, 0, 0, 0, 0, 0]);
  assert.equal(appendBlankRows(bm, 0), bm);
});

/* ── 래스터 명령: 제조사 SDK 출력과 바이트 단위로 같아야 한다 ──
 * 골든 값 출처: LabelForge (MIT) src/printer/dialects/x2/__fixtures__/vendor-goldens.json
 * — 제조사 웹 SDK 의 processImageData() 출력을 캡처한 것.
 * pako 버전이나 zlib 옵션(windowBits 10)이 바뀌어 출력이 달라지면 여기서 잡힌다.
 */
const GOLDENS = [
  ['box-384x120', 384, 120, 'HxAAMAB4AAAAKyiR7coxEQAACASgb250nQzhCTMJp1Qv3/d93/d93/d937/zAXhpALtO64k=',
    (x, y) => x > 8 && x < 88 && y > 8 && y < 88],
  ['stride-383x40', 383, 40, 'HxAAMAAoAAAAGSiRm+SpMmkUjaJRNIpG0SgaRfRFAIV3fZ8=', (x) => x % 3 === 0],
  ['stride-385x40', 385, 40, 'HxAAMQAoAAAAIiiRm+SpMokU1ECS6lENoxpGNYxqGNUwqmFUAyUaAFPBkZ8=', (x) => x % 3 === 0],
  ['transparent-384x16', 384, 16, 'HxAAMAAQAAAADyiRY2AYBaNg5AIAAwAAAQ==', () => false],
  ['solid-black-48x48', 48, 48, 'HxAABgAwAAAADSiR+/9/FOADAPf/HvA=', () => true],
];

for (const [name, w, h, expected, isBlack] of GOLDENS) {
  test(`encodeRaster 골든: ${name}`, () => {
    const bm = createBitmap(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (isBlack(x, y)) setDot(bm, x, y);
    assert.equal(Buffer.from(encodeRaster(bm)).toString('base64'), expected);
  });
}

test('encodeRaster: 헤더는 행바이트·높이·압축길이, 풀면 원본', () => {
  const bm = createBitmap(320, 240);
  for (let y = 0; y < 240; y += 7) for (let x = 0; x < 320; x += 5) setDot(bm, x, y);
  const out = encodeRaster(bm);
  assert.equal(hex(out.subarray(0, 6)), '1f 10 00 28 00 f0', '40바이트/행, 240행 (문서의 캡처와 같은 헤더)');
  const len = (out[6] << 24) | (out[7] << 16) | (out[8] << 8) | out[9];
  assert.equal(len, out.length - 10);
  assert.deepEqual(inflate(out.subarray(10)), bm.data);
});

/* ── 작업 프레이밍 ── */
test('buildJob: 간격 라벨은 제조사 앱 캡처와 같은 순서', () => {
  const bm = createBitmap(320, 240);
  const { stream, epilogue } = buildJob(bm, { paper: 'gap', density: 10 });
  const raster = encodeRaster(bm);
  const head = '1f 80 02 20 1f 70 02 0a 00 00 00 00 00 00 1f c0 01 00 1f 11 51';
  const tail = '1f 12 20 00 1f c0 01 01';
  assert.equal(hex(stream), `${head} ${hex(raster)} ${tail}`);
  assert.equal(hex(epilogue), '1f 11 50');
});

test('buildJob: 연속 용지는 용지 종류 10, 경계 찾기도 "없음"', () => {
  const { stream } = buildJob(createBitmap(384, 8), { paper: 'continuous' });
  assert.equal(hex(stream.subarray(0, 4)), '1f 80 02 10');
  assert.equal(hex(stream.subarray(-8)), '1f 12 10 00 1f c0 01 01');
});

test('buildJob: 진하기는 1~15 로 자른다', () => {
  const at = (d) => buildJob(createBitmap(8, 1), { density: d }).stream[7];
  assert.deepEqual([0, 8, 99].map(at), [1, 8, 15]);
});

test('chunkBytes: 90바이트씩, 이어 붙이면 원본', () => {
  const bytes = Uint8Array.from({ length: 200 }, (_, i) => i);
  const chunks = chunkBytes(bytes);
  assert.deepEqual(chunks.map(c => c.length), [90, 90, 20]);
  assert.deepEqual(Uint8Array.from(chunks.flatMap(c => [...c])), bytes);
});

test('readGrant: 01 프레임만 크레딧 (02 DC 00 은 MTU 통지)', () => {
  assert.deepEqual(readGrant(Uint8Array.of(0x01, 0x04)), { set: 4 });
  assert.deepEqual(readGrant(Uint8Array.of(0x01, 0x01)), { add: 1 });
  assert.equal(readGrant(Uint8Array.of(0x02, 0xdc, 0x00)), null, '220 크레딧으로 읽으면 흐름 제어가 꺼진다');
  assert.equal(readGrant(Uint8Array.of(0x01)), null);
});

test('응답 해석', () => {
  assert.equal(isDoneReply(Uint8Array.of(0x4f, 0x4b)), true);
  assert.equal(isDoneReply(Uint8Array.of(0x00, 0x55)), false);
  assert.equal(decodeBattery(Uint8Array.of(0x00, 87)), 87);
  assert.equal(decodeBattery(Uint8Array.of(0x10, 0xff)), null);
  assert.equal(Math.round(printDurationMs(43)), 2000, '실측 속도의 2배를 기다린다');
});

/* ── 인쇄 절차: 가짜 프린터로 흐름 제어를 검증 ── */

/**
 * 가짜 프린터.
 *   - 쓰기를 모두 기록한다
 *   - credits: true 면 연결 직후 창 4를 주고, 청크 하나 받을 때마다 1개 돌려준다
 *   - stopPrintJob 뒤의 절취 이송(1F 11 50)을 받으면 "OK" 를 보낸다 (replyDone)
 */
function fakePrinter({ credits = true, replyDone = true } = {}) {
  const writes = [];
  let statusFn = () => {};
  let creditFn = () => {};
  let outstanding = 0;      // 크레딧 없이 보낸 청크 수 (0 초과면 흐름 제어 위반)
  let window = 0;
  let maxOverrun = 0;
  const port = {
    onStatus:  (fn) => { statusFn = fn; },
    onCredits: (fn) => { creditFn = fn; },
    write: async (bytes) => {
      writes.push(Uint8Array.from(bytes));
      if (credits) {
        window--;
        if (window < 0) { outstanding++; maxOverrun = Math.max(maxOverrun, outstanding); }
        setTimeout(() => { window++; creditFn(Uint8Array.of(0x01, 0x01)); }, 1);
      }
      if (replyDone && bytes.length === 3 && bytes[0] === 0x1f && bytes[1] === 0x11 && bytes[2] === 0x50) {
        setTimeout(() => statusFn(Uint8Array.of(0x4f, 0x4b)), 3);
      }
    },
  };
  return {
    port, writes,
    open() { if (credits) { window = 4; creditFn(Uint8Array.of(0x01, 0x04)); } },
    status: (bytes) => statusFn(bytes),
    get maxOverrun() { return maxOverrun; },
  };
}

const FAST = { queryTimeoutMs: 20, minDoneTimeoutMs: 60, creditTimeoutMs: 200 };

function sampleBitmap() {
  // 압축이 잘 안 되게 채워 청크가 여러 개 나오도록
  const bm = createBitmap(384, 120);
  let s = 12345;
  for (let i = 0; i < bm.data.length; i++) { s = (s * 1103515245 + 12345) >>> 0; bm.data[i] = s >>> 24; }
  return bm;
}

test('P50Session.print: 작업 전체가 순서대로, 크레딧 범위 안에서 나간다', async () => {
  const fake = fakePrinter();
  const session = new P50Session(fake.port, FAST);
  fake.open();
  const bm = sampleBitmap();
  const progress = [];
  const result = await session.print(bm, { paper: 'continuous', density: 10, onProgress: p => progress.push(p.phase) });

  const { stream, epilogue } = buildJob(bm, { paper: 'continuous', density: 10 });
  const sent = fake.writes.flatMap(w => [...w]);
  assert.deepEqual(Uint8Array.from(sent), Uint8Array.from([...stream, ...epilogue]));
  assert.ok(fake.writes.length > 10, '여러 청크로 나뉘어야 의미 있는 테스트');
  assert.ok(fake.writes.slice(0, -1).every(w => w.length <= CHUNK_SIZE));
  assert.equal(fake.maxOverrun, 0, '크레딧 없이 보낸 청크가 없어야 한다');
  assert.equal(result.acknowledged, true);
  assert.equal(progress.at(-1), 'done');
  assert.equal(session.hasFlowControl, true);
});

test('P50Session.print: 뒤 여백만큼 행이 늘어난다', async () => {
  const fake = fakePrinter();
  const session = new P50Session(fake.port, FAST);
  fake.open();
  await session.print(createBitmap(384, 10), { feedAfterDots: 96 });
  const sent = Uint8Array.from(fake.writes.flatMap(w => [...w]));
  // 설정(4) + 파라미터(10) + 시작(4) + 되감기(3) 뒤가 래스터 헤더
  assert.equal(hex(sent.subarray(21, 27)), '1f 10 00 30 00 6a', '10 + 96 = 106행');
});

test('P50Session.print: 여러 장은 장마다 OK 를 기다린 뒤 같은 작업을 다시 보낸다', async () => {
  const fake = fakePrinter();
  const session = new P50Session(fake.port, FAST);
  fake.open();
  const bm = createBitmap(384, 16);
  const result = await session.print(bm, { copies: 3 });
  const { stream, epilogue } = buildJob(bm);
  const one = [...stream, ...epilogue];
  assert.deepEqual(fake.writes.flatMap(w => [...w]), [...one, ...one, ...one]);
  assert.equal(result.acknowledged, true);
});

test('P50Session.print: OK 가 안 오면 실패로 던지지 않고 acknowledged=false', async () => {
  const fake = fakePrinter({ replyDone: false });
  const session = new P50Session(fake.port, FAST);
  fake.open();
  const result = await session.print(createBitmap(384, 8));
  assert.equal(result.acknowledged, false);
});

test('P50Session.print: 보내는 도중에 온 OK 는 이 작업의 완료로 치지 않는다', async () => {
  const fake = fakePrinter({ replyDone: false });
  const session = new P50Session(fake.port, FAST);
  fake.open();
  const bm = sampleBitmap();
  const printing = session.print(bm);
  setTimeout(() => fake.status(Uint8Array.of(0x4f, 0x4b)), 5);   // 전송 중에 도착한 묵은 OK
  const result = await printing;
  assert.equal(result.acknowledged, false);
});

test('P50Session.print: 크레딧 알림이 전혀 없으면 고정 간격으로 보낸다', async () => {
  const fake = fakePrinter({ credits: false });
  const session = new P50Session(fake.port, FAST);
  const bm = createBitmap(384, 8);
  const result = await session.print(bm);
  const { stream, epilogue } = buildJob(bm);
  assert.deepEqual(fake.writes.flatMap(w => [...w]), [...stream, ...epilogue]);
  assert.equal(session.hasFlowControl, false);
  assert.equal(result.acknowledged, true);
});

test('P50Session.print: 취소하면 남은 청크를 보내지 않는다', async () => {
  const fake = fakePrinter();
  const session = new P50Session(fake.port, FAST);
  fake.open();
  const abort = new AbortController();
  const bm = sampleBitmap();
  const total = buildJob(bm).stream.length;
  const printing = session.print(bm, { signal: abort.signal, onProgress: (p) => { if (p.sent > 300) abort.abort(); } });
  await assert.rejects(printing, { name: 'AbortError' });
  const sent = fake.writes.reduce((n, w) => n + w.length, 0);
  assert.ok(sent < total, `전부 보내면 안 된다 (${sent}/${total})`);
});

test('P50Session.query: 다음 알림을 응답으로 받고, 무응답이면 null', async () => {
  const fake = fakePrinter({ credits: false, replyDone: false });
  const session = new P50Session(fake.port, FAST);
  const p = session.battery();
  setTimeout(() => fake.status(Uint8Array.of(0x00, 64)), 2);
  assert.equal(await p, 64);
  assert.equal(await session.battery(), null);
  assert.equal(hex(fake.writes[0]), '10 ff 50 f1');
});

test('CreditWindow: 끊기면 timeout 뒤 진행한다 (영영 멈추지 않는다)', async () => {
  const w = new CreditWindow();
  w.onNotify(Uint8Array.of(0x01, 0x04));
  for (let i = 0; i < 4; i++) await w.acquire();
  const t0 = Date.now();
  await w.acquire({ timeoutMs: 30 });
  assert.ok(Date.now() - t0 >= 25);
});

// ── 좁은 용지: 헤드 폭에 자리 잡기 ─────────────────────────────────────────────

import { placeOnHead, getDot } from '../src/lib/printer/bitmap.js';

test('placeOnHead: 좁은 그림을 왼쪽·가운데·오른쪽에 놓는다', () => {
  const bm = createBitmap(10, 2);
  setDot(bm, 0, 0);
  setDot(bm, 9, 1);
  const dotsOf = (b) => {
    const out = [];
    for (let y = 0; y < b.heightDots; y++) for (let x = 0; x < b.widthDots; x++) if (getDot(b, x, y)) out.push([x, y]);
    return out;
  };
  const left = placeOnHead(bm, 32, 'left');
  assert.equal(left.widthDots, 32);
  assert.equal(left.rowBytes, 4);
  assert.deepEqual(dotsOf(left), [[0, 0], [9, 1]]);
  assert.deepEqual(dotsOf(placeOnHead(bm, 32, 'center')), [[11, 0], [20, 1]]);
  assert.deepEqual(dotsOf(placeOnHead(bm, 32, 'right')), [[22, 0], [31, 1]]);
  assert.deepEqual(dotsOf(placeOnHead(bm, 32)), [[11, 0], [20, 1]], '기본은 가운데');
});

test('placeOnHead: 폭이 같으면 그대로, 넓으면 오른쪽을 자른다', () => {
  const same = createBitmap(384, 3);
  assert.equal(placeOnHead(same, 384, 'center'), same);
  const wide = createBitmap(40, 1);
  setDot(wide, 5, 0);
  setDot(wide, 39, 0);
  const cut = placeOnHead(wide, 32, 'center');
  assert.equal(cut.widthDots, 32);
  assert.equal(getDot(cut, 5, 0), true);
  assert.equal(cut.data.reduce((n, b) => n + b, 0), 128 >> 5);
});

// ── ESC/POS (Bixolon SPP-R200 · PeriPage 의 래스터와 이송) ───────────────────

import { BAND_ROWS, cmdInit, cmdRasterBand, cmdFeedDots, buildEscPosJob, sendEscPosJob, sheetIntervalMs } from '../src/lib/printer/escpos.js';
import { serialPortRequest, SPP_UUID, isMobileDevice } from '../src/lib/printer/escposSerial.js';

/** 줄마다 다른 값이 들어간 그림 (띠가 섞이면 바로 드러난다) */
function stripes(widthDots, heightDots) {
  const bm = createBitmap(widthDots, heightDots);
  for (let y = 0; y < heightDots; y++) bm.data.fill((y % 255) + 1, y * bm.rowBytes, (y + 1) * bm.rowBytes);
  return bm;
}

test('ESC/POS: 래스터 띠 명령 GS v 0', () => {
  const bm = stripes(384, 100);
  const band = cmdRasterBand(bm, 48, 3);
  // GS 'v' '0' m=0  xL xH = 48 바이트/행  yL yH = 3행
  assert.deepEqual([...band.subarray(0, 8)], [0x1d, 0x76, 0x30, 0x00, 48, 0, 3, 0]);
  assert.equal(band.length, 8 + 48 * 3);
  assert.equal(band[8], 49);
  assert.equal(band[8 + 48], 50);
  assert.equal(band[band.length - 1], 51);
});

test('ESC/POS: 행 수가 255 를 넘으면 yH 로 넘어간다', () => {
  const band = cmdRasterBand(stripes(16, 300), 0, 300);
  assert.deepEqual([...band.subarray(4, 8)], [2, 0, 300 & 0xff, 300 >> 8]);
});

test('ESC/POS: 이송은 255 dots 씩 나눠 보낸다', () => {
  assert.deepEqual([...cmdFeedDots(96)], [0x1b, 0x4a, 96]);
  assert.deepEqual([...cmdFeedDots(600)], [0x1b, 0x4a, 255, 0x1b, 0x4a, 255, 0x1b, 0x4a, 90]);
  assert.equal(cmdFeedDots(0).length, 0);
  assert.equal(cmdFeedDots(-5).length, 0);
});

test('ESC/POS: 작업 = 초기화 + 띠들 + 이송, 띠를 이으면 원본 그림', () => {
  const bm = stripes(384, BAND_ROWS * 2 + 10);
  const chunks = buildEscPosJob(bm, { feedAfterDots: 96 });
  assert.deepEqual([...chunks[0]], [...cmdInit()]);
  assert.deepEqual([...chunks[0]], [0x1b, 0x40]);
  assert.equal(chunks.length, 1 + 3 + 1);
  assert.deepEqual([...chunks.at(-1)], [0x1b, 0x4a, 96]);
  const rows = chunks.slice(1, 4).map(c => c[6] | (c[7] << 8));
  assert.deepEqual(rows, [BAND_ROWS, BAND_ROWS, 10]);
  const image = Buffer.concat(chunks.slice(1, 4).map(c => Buffer.from(c.subarray(8))));
  assert.deepEqual([...image], [...bm.data]);
  // 뒤 여백이 없으면 이송 명령도 없다
  assert.equal(buildEscPosJob(bm).length, 1 + 3);
});

test('ESC/POS: 스티커 한 장(30mm = 240행)은 그림 명령 하나 — 막대 중간에 이음매가 없다', () => {
  const bm = stripes(384, 240);
  const rasters = buildEscPosJob(bm, { paper: 'gap' }).filter(c => c[0] === 0x1d);
  assert.equal(rasters.length, 1);
  assert.equal(rasters[0][6] | (rasters[0][7] << 8), 240);
  assert.deepEqual([...rasters[0].subarray(8)], [...bm.data]);
  assert.equal(BAND_ROWS >= 240, true);
});

test('ESC/POS: 갭 용지(실험)는 매 장 끝에 FF 를 보낸다', async () => {
  const bm = stripes(384, 10);
  const written = [];
  await sendEscPosJob(async (b) => { written.push([...b]); }, bm, { copies: 2, paper: 'gap' });
  assert.deepEqual(written.map(b => b[0]), [0x1b, 0x1d, 0x0c, 0x1b, 0x1d, 0x0c]);
  // paper 를 안 주면 연속 용지 — FF 없음
  const plain = [];
  await sendEscPosJob(async (b) => { plain.push([...b]); }, bm, { copies: 1 });
  assert.deepEqual(plain.map(b => b[0]), [0x1b, 0x1d]);
});

test('ESC/POS 전송: 순서대로 다 보내고 진행률을 알린다', async () => {
  const bm = stripes(384, 100);
  const expected = buildEscPosJob(bm, { feedAfterDots: 40 });
  const written = [];
  const progress = [];
  const result = await sendEscPosJob(async (b) => { written.push(b); }, bm, {
    copies: 2, feedAfterDots: 40, onProgress: (p) => progress.push(p),
  });
  assert.deepEqual(result, { acknowledged: true });
  assert.equal(written.length, expected.length * 2);
  const once = Buffer.concat(expected.map(c => Buffer.from(c)));
  assert.deepEqual(Buffer.concat(written.map(c => Buffer.from(c))), Buffer.concat([once, once]));
  assert.equal(progress.at(-1).sent, progress.at(-1).total);
  assert.equal(progress.at(-1).copy, 2);
  assert.equal(progress.every(p => p.phase === 'transfer' && p.sent <= p.total), true);
});

test('ESC/POS 전송: 취소는 장과 장 사이에서만 — 보내던 장은 이송까지 다 보낸다', async () => {
  const bm = stripes(384, 240);
  const sheet = buildEscPosJob(bm, { feedAfterDots: 16, paper: 'gap' });
  assert.deepEqual(sheet.map(c => c[0]), [0x1b, 0x1d, 0x1b, 0x0c]);
  const abort = new AbortController();
  const written = [];
  await assert.rejects(
    sendEscPosJob(async (b) => {
      written.push(b);
      // 둘째 장의 그림을 보내는 도중에 취소
      if (written.length === sheet.length + 2) abort.abort(new DOMException('취소', 'AbortError'));
    }, bm, { copies: 5, feedAfterDots: 16, paper: 'gap', signal: abort.signal }),
    { name: 'AbortError' },
  );
  // 둘째 장까지는 끝까지(이송 · FF 포함) 가고, 셋째 장은 시작하지 않는다
  assert.equal(written.length, sheet.length * 2);
  assert.deepEqual([...written.at(-1)], [0x0c]);
});

test('ESC/POS 전송: 시작 전에 취소돼 있으면 아무것도 보내지 않는다', async () => {
  const written = [];
  await assert.rejects(
    sendEscPosJob(async (b) => { written.push(b); }, stripes(384, 10), { signal: AbortSignal.abort(new DOMException('취소', 'AbortError')) }),
    { name: 'AbortError' },
  );
  assert.equal(written.length, 0);
});

// ── 한 장씩 띄워 보내기 (취소할 것이 남게) ──

/** 가짜 시계: sleep 은 기다리지 않고 시계만 돌린다 */
function fakeClock(start = 1_000_000) {
  const clock = { t: start, sleeps: [] };
  clock.now = () => clock.t;
  clock.sleep = async (ms, signal) => { signal?.throwIfAborted(); clock.sleeps.push(ms); clock.t += ms; };
  return clock;
}

test('장 사이 간격: 스티커 한 장은 1초쯤, 길수록 길다', () => {
  assert.equal(sheetIntervalMs(240, 0), 1000);          // 30mm ÷ 50mm/s + 0.4초
  assert.equal(sheetIntervalMs(144, 112), 1040);        // 그림 18mm + 이송 14mm
  assert.equal(sheetIntervalMs(837, 96) > sheetIntervalMs(240, 0), true);
  assert.equal(sheetIntervalMs(0, 0), 400);
});

test('ESC/POS 전송: 간격을 주면 장과 장 사이에서만 기다린다', async () => {
  const clock = fakeClock();
  const events = [];
  const sheetTimes = [];
  await sendEscPosJob(async (b) => { events.push(b[0] === 0x1d ? 'sheet' : null); }, stripes(384, 240), {
    copies: 3, paper: 'gap', sheetIntervalMs: 1000, now: clock.now,
    sleep: async (ms, signal) => { events.push(`wait${ms}`); await clock.sleep(ms, signal); },
    onSheetSent: (at) => sheetTimes.push(at),
  });
  assert.deepEqual(events.filter(Boolean), ['sheet', 'wait1000', 'sheet', 'wait1000', 'sheet']);
  assert.deepEqual(sheetTimes, [1_000_000, 1_001_000, 1_002_000]);
});

test('ESC/POS 전송: 간격을 안 주면 기다리지 않는다 (PeriPage 등 기존 동작)', async () => {
  const clock = fakeClock();
  await sendEscPosJob(async () => {}, stripes(384, 10), { copies: 3, now: clock.now, sleep: clock.sleep });
  assert.deepEqual(clock.sleeps, []);
});

test('ESC/POS 전송: 앞 작업의 마지막 장에서 이어서 센다 — 지난 만큼은 빼고 기다린다', async () => {
  const clock = fakeClock();
  await sendEscPosJob(async () => {}, stripes(384, 10), {
    sheetIntervalMs: 1000, lastSheetAt: clock.t - 300, now: clock.now, sleep: clock.sleep,
  });
  assert.deepEqual(clock.sleeps, [700]);
  // 충분히 지났으면 바로 보낸다
  const later = fakeClock();
  await sendEscPosJob(async () => {}, stripes(384, 10), {
    sheetIntervalMs: 1000, lastSheetAt: later.t - 5000, now: later.now, sleep: later.sleep,
  });
  assert.deepEqual(later.sleeps, []);
});

test('ESC/POS 전송: 기다리는 중에 취소하면 다음 장을 보내지 않는다', async () => {
  const clock = fakeClock();
  const abort = new AbortController();
  const written = [];
  const sent = [];
  await assert.rejects(
    sendEscPosJob(async (b) => { written.push(b); }, stripes(384, 240), {
      copies: 50, paper: 'gap', sheetIntervalMs: 1000, signal: abort.signal, now: clock.now,
      onSheetSent: () => sent.push(1),
      // 둘째 장을 보낸 뒤 기다리는 동안 취소 버튼을 누른다
      sleep: async (ms, signal) => {
        if (sent.length === 2) abort.abort(new DOMException('취소', 'AbortError'));
        signal.throwIfAborted();
        clock.t += ms;
      },
    }),
    { name: 'AbortError' },
  );
  assert.equal(sent.length, 2);
  assert.equal(written.length, 3 * 2);   // 장마다 초기화 · 그림 · FF
});

test('ESC/POS 전송: 진짜 대기도 취소하면 바로 깬다', async () => {
  const abort = new AbortController();
  const started = Date.now();
  setTimeout(() => abort.abort(new DOMException('취소', 'AbortError')), 30);
  await assert.rejects(
    sendEscPosJob(async () => {}, stripes(384, 10), { copies: 2, sheetIntervalMs: 60_000, signal: abort.signal }),
    { name: 'AbortError' },
  );
  assert.equal(Date.now() - started < 5000, true);
});

test('ESC/POS 전송: 쓰기 오류는 그대로 올라온다', async () => {
  await assert.rejects(
    sendEscPosJob(async () => { throw new Error('포트 끊김'); }, stripes(384, 10)),
    /포트 끊김/,
  );
});

test('Bixolon 포트 요청: 블루투스 전용으로 보이게 필터와 허용 목록을 같이 보낸다', () => {
  const req = serialPortRequest();
  assert.deepEqual(req.filters, [{ bluetoothServiceClassId: SPP_UUID }]);
  // 이 값이 없으면 크롬이 블루투스 안내 없이 빈 목록을 띄운다
  assert.deepEqual(req.allowedBluetoothServiceClassIds, [SPP_UUID]);
  assert.equal(SPP_UUID, '00001101-0000-1000-8000-00805f9b34fb');
});

test('Bixolon 은 PC 전용: 휴대폰·태블릿을 알아본다', () => {
  assert.equal(isMobileDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36', platform: 'Win32', maxTouchPoints: 0 }), false);
  assert.equal(isMobileDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 10 }), false, '터치 화면 노트북은 PC');
  assert.equal(isMobileDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }), false);
  assert.equal(isMobileDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918N) Chrome/138.0.0.0 Mobile Safari/537.36' }), true);
  assert.equal(isMobileDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }), true);
  assert.equal(isMobileDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }), true, '아이패드 데스크톱 모드');
  assert.equal(isMobileDevice({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', userAgentData: { mobile: true } }), true);
  assert.equal(isMobileDevice(undefined), false);
});

test('그림에서 찍히는 행의 범위를 찾고, 세로로 옮길 수 있다', () => {
  const bm = createBitmap(16, 10);
  assert.equal(inkRows(bm), null);
  setDot(bm, 3, 2);
  setDot(bm, 15, 5);
  assert.deepEqual(inkRows(bm), { first: 2, last: 5 });

  const down = shiftRows(bm, 3);
  assert.deepEqual(inkRows(down), { first: 5, last: 8 });
  assert.ok(getDot(down, 3, 5) && getDot(down, 15, 8));
  assert.equal(down.heightDots, 10);
  assert.deepEqual(inkRows(bm), { first: 2, last: 5 }, '원본은 그대로');

  const up = shiftRows(bm, -2);
  assert.deepEqual(inkRows(up), { first: 0, last: 3 });
  assert.deepEqual([...shiftRows(bm, 0).data], [...bm.data]);
  // 그림 밖으로 밀려난 행은 사라진다
  assert.deepEqual(inkRows(shiftRows(bm, 6)), { first: 8, last: 8 });
  assert.equal(inkRows(shiftRows(bm, 10)), null);
});
