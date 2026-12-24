import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBitmap } from '../src/lib/printer/bitmap.js';
import {
  cmdStart, cmdEnd, cmdDensity, cmdSeekGap, readGrant, readPacketBytes, isEndReply, isSeekDoneReply, buildJob,
  BLOCK_ROWS, CHUNK_SIZE, NAME_PREFIXES,
} from '../src/lib/printer/peripageProtocol.js';
import { PeriPageSession } from '../src/lib/printer/peripageSession.js';
import { PRINTERS, printerById, headFor } from '../src/lib/printer/printers.js';

const hex = (bytes) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** 줄마다 다른 값이 들어간 그림 (블록이 섞이면 바로 드러난다) */
function stripes(widthDots, heightDots) {
  const bm = createBitmap(widthDots, heightDots);
  for (let y = 0; y < heightDots; y++) bm.data.fill((y % 255) + 1, y * bm.rowBytes, (y + 1) * bm.rowBytes);
  return bm;
}

/**
 * 받은 바이트를 프린터처럼 해석한다.
 * 명령 경계가 쓰기 경계와 무관해야 하므로 (바이트 흐름) 전부 이어 붙인 뒤에 읽는다.
 */
function parseStream(bytes) {
  const out = { density: [], starts: 0, blockRows: [], raster: [], rowBytes: 0, feed: 0, ends: 0, order: [] };
  let i = 0;
  while (i < bytes.length) {
    const [a, b, c, d] = [bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]];
    if (a === 0x10 && b === 0xff && c === 0x10 && d === 0x00) { out.density.push(bytes[i + 4]); out.order.push('density'); i += 5; continue; }
    if (a === 0x10 && b === 0xff && c === 0xfe && d === 0x01) {
      assert.deepEqual(Array.from(bytes.slice(i + 4, i + 16)), new Array(12).fill(0), '시작 명령 뒤 0 열두 개');
      out.starts++; out.order.push('start'); i += 16; continue;
    }
    if (a === 0x10 && b === 0xff && c === 0xfe && d === 0x45) { out.ends++; out.order.push('end'); i += 4; continue; }
    if (a === 0x1b && b === 0x4a) { out.feed += c; out.order.push('feed'); i += 3; continue; }
    if (a === 0x1d && b === 0x0c) { out.order.push('seek'); i += 2; continue; }
    if (a === 0x1d && b === 0x76 && c === 0x30 && d === 0x00) {
      const x = bytes[i + 4] | (bytes[i + 5] << 8);
      const y = bytes[i + 6] | (bytes[i + 7] << 8);
      out.rowBytes = x;
      out.blockRows.push(y);
      out.raster.push(...bytes.slice(i + 8, i + 8 + x * y));
      out.order.push('raster');
      i += 8 + x * y;
      continue;
    }
    throw new Error(`해석할 수 없는 바이트 0x${a.toString(16)} (위치 ${i})`);
  }
  return out;
}

/**
 * 가짜 프린터.
 *   initial   연결 직후 보내는 허용: 'now'(바로) | 'late'(첫 쓰기 뒤에 도착) | 'lost'(안 옴) | 'none'(흐름 제어 없음)
 *   window    처음 허용 개수
 *   packet    FF03 으로 알리는 한 번 쓰기 크기 (없으면 안 알림)
 *   replyEnd  끝 표시에 AA 로 답하는지
 *   endReply  끝 표시에 답할 때 보내는 바이트 (기본 AA). 틈 찾기를 넣은 작업에 "OK" 로 답하는 펌웨어를 흉내 낼 때 바꾼다
 */
function fakePeriPage({ initial = 'now', window = 4, packet = 100, replyEnd = true, endReply = [0xaa] } = {}) {
  const writes = [];
  const all = [];
  let onStatus = () => {};
  let onCredits = () => {};
  let outstanding = 0;
  let maxOutstanding = 0;
  let first = true;
  const flow = initial !== 'none';
  const port = {
    onStatus: (fn) => { onStatus = fn; },
    onCredits: (fn) => { onCredits = fn; },
    async write(bytes) {
      const copy = Uint8Array.from(bytes);
      writes.push(copy);
      all.push(...copy);
      outstanding++;
      maxOutstanding = Math.max(maxOutstanding, outstanding);
      const wasFirst = first;
      first = false;
      if (!flow) return;
      setTimeout(() => {
        if (wasFirst && initial === 'late') onCredits(Uint8Array.of(0x01, window));
        outstanding--;
        onCredits(Uint8Array.of(0x01, 0x01));
        // 끝 표시까지 읽었으면 AA
        const n = all.length;
        if (replyEnd && n >= 4 && all[n - 4] === 0x10 && all[n - 3] === 0xff && all[n - 2] === 0xfe && all[n - 1] === 0x45) {
          onStatus(Uint8Array.from(endReply));
        }
      }, 1);
    },
  };
  const connect = () => {
    if (initial === 'now') {
      onCredits(Uint8Array.of(0x01, window));
      if (packet) onCredits(Uint8Array.of(0x02, packet & 0xff, packet >> 8));
    }
  };
  return { port, connect, writes, all, get maxOutstanding() { return maxOutstanding; } };
}

const FAST = { initialGrantWaitMs: 20, firstGrantWaitMs: 50, creditTimeoutMs: 200, endTimeoutMs: 80, idleDelayMs: 0 };

async function open(fake, opts = FAST) {
  const session = new PeriPageSession(fake.port, opts);
  fake.connect();
  await session.handshake();
  return session;
}

// ── 명령 바이트 ──────────────────────────────────────────────────────────────

test('PeriPage 명령: 시작 · 끝 · 진하기', () => {
  assert.equal(hex(cmdStart()), '10 ff fe 01 00 00 00 00 00 00 00 00 00 00 00 00');
  assert.equal(hex(cmdEnd()), '10 ff fe 45');
  assert.equal(hex(cmdDensity(0)), '10 ff 10 00 00');
  assert.equal(hex(cmdDensity(2)), '10 ff 10 00 02');
  assert.equal(hex(cmdDensity(9)), '10 ff 10 00 02', '범위를 넘으면 2 로 자른다');
  assert.equal(hex(cmdDensity(-3)), '10 ff 10 00 00');
  assert.equal(hex(cmdDensity(undefined)), '10 ff 10 00 01', '값이 없으면 보통');
  assert.equal(hex(cmdDensity('x')), '10 ff 10 00 01');
});

test('PeriPage FF03 해석: 01 N 은 더하기, 02 lo hi 는 쓰기 크기', () => {
  assert.deepEqual(readGrant(Uint8Array.of(0x01, 0x04)), { add: 4 });
  assert.deepEqual(readGrant(Uint8Array.of(0x01, 0x00)), { add: 0 });
  assert.equal(readGrant(Uint8Array.of(0x02, 0x64, 0x00)), null);
  assert.equal(readPacketBytes(Uint8Array.of(0x02, 0x64, 0x00)), 100);
  assert.equal(readPacketBytes(Uint8Array.of(0x02, 0xb6, 0x00)), 182);
  assert.equal(readPacketBytes(Uint8Array.of(0x01, 0x04)), null);
  assert.equal(isEndReply(Uint8Array.of(0xaa)), true);
  assert.equal(isEndReply(Uint8Array.of(0x4f, 0x4b)), false, '"OK" 는 끝 응답이 아니다');
});

test('PeriPage 작업: 블록마다 시작 + 래스터, 끝에 이송 + 끝 표시. 이으면 원본 그림', () => {
  const bm = stripes(384, BLOCK_ROWS * 2 + 10);
  const job = buildJob(bm, { density: 2, feedAfterDots: 300 });
  assert.equal(hex(job.setup), '10 ff 10 00 02');
  assert.equal(job.blocks.length, 3);
  for (const block of job.blocks) assert.equal(hex(block.subarray(0, 4)), '10 ff fe 01', '블록은 시작 명령으로 연다');

  const parsed = parseStream([...job.setup, ...job.blocks.flatMap(b => [...b]), ...job.tail]);
  assert.deepEqual(parsed.blockRows, [BLOCK_ROWS, BLOCK_ROWS, 10]);
  assert.equal(parsed.rowBytes, 48);
  assert.deepEqual(parsed.raster, Array.from(bm.data));
  assert.equal(parsed.feed, 300, '255 를 넘는 이송은 나눠 보낸다');
  assert.deepEqual(parsed.order, ['density', 'start', 'raster', 'start', 'raster', 'start', 'raster', 'feed', 'feed', 'end']);
});

test('PeriPage 작업: 뒤 여백이 0 이면 이송 없이 끝 표시만', () => {
  const job = buildJob(stripes(384, 8), { feedAfterDots: 0 });
  assert.equal(hex(job.tail), '10 ff fe 45');
});

// ── 인쇄 절차 ────────────────────────────────────────────────────────────────

test('PeriPage 인쇄: 전체가 순서대로, 허용 범위 안에서, 알려준 크기 이하로 나간다', async () => {
  const fake = fakePeriPage();
  const session = await open(fake);
  const bm = stripes(384, 250);
  const progress = [];
  const result = await session.print(bm, { density: 1, feedAfterDots: 96, onProgress: p => progress.push(p) });

  assert.deepEqual(result, { acknowledged: true });
  assert.equal(session.hasFlowControl, true);
  assert.ok(fake.maxOutstanding <= 4, `동시에 ${fake.maxOutstanding}개가 나갔다`);
  assert.ok(fake.maxOutstanding >= 2, '허용 범위를 실제로 쓴다 (하나씩만 보내면 느리다)');
  assert.ok(fake.writes.every(w => w.length <= CHUNK_SIZE));

  const parsed = parseStream(fake.all);
  assert.deepEqual(parsed.raster, Array.from(bm.data));
  assert.equal(parsed.starts, 3, '시작 명령은 블록 수만큼 (연결 확인용으로 따로 쓰지 않는다)');
  assert.deepEqual(parsed.density, [1]);
  assert.equal(parsed.feed, 96);
  assert.equal(parsed.ends, 1);
  assert.equal(parsed.order.at(-1), 'end');

  const transfer = progress.filter(p => p.phase === 'transfer');
  assert.equal(transfer.at(-1).sent, transfer.at(-1).total);
  assert.deepEqual(progress.slice(-2).map(p => p.phase), ['printing', 'done']);
});

test('PeriPage 인쇄: 프린터가 알린 쓰기 크기가 더 작으면 그쪽을 따른다', async () => {
  const fake = fakePeriPage({ packet: 20 });
  const session = await open(fake);
  await session.print(stripes(384, 20), {});
  assert.equal(session.packetBytes, 20);
  assert.ok(fake.writes.every(w => w.length <= 20));
});

test('PeriPage 인쇄: 프린터가 더 큰 크기를 알려도 상한(90)을 넘기지 않는다', async () => {
  const fake = fakePeriPage({ packet: 182 });
  const session = await open(fake);
  await session.print(stripes(384, 20), {});
  assert.equal(session.packetBytes, CHUNK_SIZE);
});

test('PeriPage 인쇄: 처음 허용 알림을 잃어버리면 시작 명령으로 깨우고 4개 창을 가정한다', async () => {
  const fake = fakePeriPage({ initial: 'lost' });
  const session = await open(fake);
  assert.equal(session.hasFlowControl, false, '아직 아무 알림도 못 받았다');

  const bm = stripes(384, 200);
  const result = await session.print(bm, {});
  assert.deepEqual(result, { acknowledged: true });
  assert.equal(hex(fake.writes[0]), hex(cmdStart()), '첫 쓰기는 짧은 시작 명령 하나');
  assert.equal(session.hasFlowControl, true);
  assert.ok(fake.maxOutstanding <= 4, `동시에 ${fake.maxOutstanding}개가 나갔다`);
  assert.ok(fake.maxOutstanding >= 2);
  assert.deepEqual(parseStream(fake.all).raster, Array.from(bm.data));
});

test('PeriPage 인쇄: 처음 허용 알림이 늦게 오면 방금 쓴 한 번을 빼고 센다', async () => {
  const fake = fakePeriPage({ initial: 'late' });
  const session = await open(fake);
  const bm = stripes(384, 200);
  await session.print(bm, {});
  assert.ok(fake.maxOutstanding <= 4, `동시에 ${fake.maxOutstanding}개가 나갔다`);
  assert.deepEqual(parseStream(fake.all).raster, Array.from(bm.data));
});

test('PeriPage 인쇄: 깨우기는 연결당 한 번만', async () => {
  const fake = fakePeriPage({ initial: 'lost' });
  const session = await open(fake);
  await session.print(stripes(384, 8), {});
  const before = parseStream(fake.all).starts;
  await session.print(stripes(384, 8), {});
  assert.equal(parseStream(fake.all).starts - before, 1, '두 번째 인쇄는 블록의 시작 명령 하나뿐');
});

test('PeriPage 인쇄: 흐름 제어 알림이 전혀 없어도 끝까지 보내고, AA 가 없으면 acknowledged=false', async () => {
  const fake = fakePeriPage({ initial: 'none' });
  const session = await open(fake);
  const bm = stripes(384, 100);
  const result = await session.print(bm, {});
  assert.deepEqual(result, { acknowledged: false });
  assert.equal(session.hasFlowControl, false);
  assert.deepEqual(parseStream(fake.all).raster, Array.from(bm.data));
});

test('PeriPage 인쇄: 여러 장은 장마다 끝 표시까지 보내고 다음 장을 시작한다', async () => {
  const fake = fakePeriPage();
  const session = await open(fake);
  const bm = stripes(384, 30);
  const result = await session.print(bm, { copies: 2, feedAfterDots: 40 });
  assert.deepEqual(result, { acknowledged: true });
  const parsed = parseStream(fake.all);
  assert.deepEqual(parsed.order, ['density', 'start', 'raster', 'feed', 'end', 'start', 'raster', 'feed', 'end']);
  assert.deepEqual(parsed.raster, [...bm.data, ...bm.data]);
});

test('PeriPage 인쇄: 취소는 블록 사이에서만 — 찍던 데서 용지를 내보내고 끝 표시로 닫는다', async () => {
  const fake = fakePeriPage();
  const session = await open(fake);
  const bm = stripes(384, BLOCK_ROWS * 4);
  const abort = new AbortController();
  await assert.rejects(
    session.print(bm, {
      feedAfterDots: 80,
      signal: abort.signal,
      onProgress: ({ sent }) => { if (sent > 100) abort.abort(); },   // 첫 블록 도중에 취소
    }),
    { name: 'AbortError' },
  );
  await tick();
  const parsed = parseStream(fake.all);   // 중간에 끊긴 명령이 있으면 여기서 던진다
  assert.deepEqual(parsed.blockRows, [BLOCK_ROWS], '시작한 블록은 끝까지 보낸다');
  assert.equal(parsed.feed, 80);
  assert.equal(parsed.order.at(-1), 'end');
});

test('PeriPage 인쇄: 시작 전에 이미 취소됐으면 아무것도 보내지 않는다', async () => {
  const fake = fakePeriPage();
  const session = await open(fake);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(session.print(stripes(384, 8), { signal: abort.signal }), { name: 'AbortError' });
  assert.equal(fake.writes.length, 0);
});

test('PeriPage 인쇄: 쓰기 오류는 그대로 올라온다', async () => {
  const fake = fakePeriPage();
  const session = await open(fake);
  let n = 0;
  const write = fake.port.write;
  fake.port.write = async (bytes) => { if (++n === 3) throw new Error('연결 끊김'); return write(bytes); };
  await assert.rejects(session.print(stripes(384, 50), {}), /연결 끊김/);
});

// ── 프린터 목록 ──────────────────────────────────────────────────────────────

test('프린터 목록: PeriPage 는 BLE, 진하기 3단계, 이름으로 거른다', () => {
  const pp = printerById('peripage');
  assert.equal(pp.id, 'peripage');
  assert.equal(pp.link, 'ble');
  assert.equal(pp.headDots, 384);
  assert.deepEqual({ min: pp.density.min, max: pp.density.max }, { min: 0, max: 2 });
  assert.equal(pp.density.labels.length, 3);
  assert.ok(pp.defaults.density >= pp.density.min && pp.defaults.density <= pp.density.max);
  assert.ok(NAME_PREFIXES.includes('PeriPage'));
  // 모든 프린터가 인쇄 창이 기대하는 모양을 갖췄다
  for (const p of PRINTERS) {
    for (const key of ['deviceName', 'chooseDevice', 'forget', 'print']) assert.ok(key in p.driver, `${p.id}.${key}`);
    assert.ok(p.density === null || (p.density.min < p.density.max), p.id);
  }
});

// ── 틈 감지 (실험) ───────────────────────────────────────────────────────────

test('PeriPage 틈 찾기 명령과 응답: 1D 0C · "OK"', () => {
  assert.equal(hex(cmdSeekGap()), '1d 0c');
  assert.equal(isSeekDoneReply(Uint8Array.of(0x4f, 0x4b)), true);
  assert.equal(isSeekDoneReply(Uint8Array.of(0xaa)), false);
  assert.equal(isSeekDoneReply(Uint8Array.of(0x45, 0x52, 0x31)), false, '"ER1" 은 아니다');
  assert.equal(isSeekDoneReply(null), false);
});

test('PeriPage 틈 감지 작업: 그림 뒤에 고정 이송 없이 틈 찾기 + 끝 표시 (용지 종류 설정은 보내지 않는다)', () => {
  const job = buildJob(stripes(384, 40), { feedAfterDots: 112, paper: 'gap' });
  assert.equal(hex(job.tail), '1d 0c 10 ff fe 45');
  const parsed = parseStream([...job.setup, ...job.blocks.flatMap(b => [...b]), ...job.tail]);
  assert.deepEqual(parsed.order, ['density', 'start', 'raster', 'seek', 'end']);
  assert.equal(parsed.feed, 0);
  // 연속 용지(기본)는 전과 같다
  assert.equal(hex(buildJob(stripes(384, 8), { feedAfterDots: 5 }).tail), '1b 4a 05 10 ff fe 45');
});

test('PeriPage 틈 감지 인쇄: 장마다 틈 찾기를 보내고, 끝 응답은 AA 든 "OK" 든 받는다', async () => {
  for (const endReply of [[0xaa], [0x4f, 0x4b]]) {
    const fake = fakePeriPage({ endReply });
    const session = await open(fake);
    const sent = [];
    const result = await session.print(stripes(384, 30), { copies: 2, paper: 'gap', feedAfterDots: 0, onSheetSent: () => sent.push(1) });
    assert.deepEqual(result, { acknowledged: true }, hex(endReply));
    assert.deepEqual(parseStream(fake.all).order, ['density', 'start', 'raster', 'seek', 'end', 'start', 'raster', 'seek', 'end']);
    assert.equal(sent.length, 2);
  }
});

test('PeriPage: 틈 찾기를 안 시킨 작업에서는 "OK" 를 끝 응답으로 읽지 않는다 (진하기 명령의 응답과 같은 글자다)', async () => {
  const fake = fakePeriPage({ endReply: [0x4f, 0x4b] });
  const session = await open(fake);
  const result = await session.print(stripes(384, 30), { feedAfterDots: 10 });
  assert.deepEqual(result, { acknowledged: false });
});

// ── 해상도 (203dpi · 304dpi) ─────────────────────────────────────────────────

test('PeriPage 는 해상도가 다른 두 기기를 따로 고른다: 203dpi(384점) · 304dpi(576점), 인쇄 폭은 둘 다 48mm', () => {
  const a = printerById('peripage');
  const b = printerById('peripage304');
  assert.deepEqual(headFor(a), { headDots: 384, dotsPerMm: 8 });
  assert.deepEqual(headFor(b), { headDots: 576, dotsPerMm: 12 });
  for (const p of [a, b]) assert.equal(p.headDots / headFor(p).dotsPerMm, 48, p.id);
  // 번갈아 쓸 때 저마다 고른 기기를 기억하게 연결(드라이버)이 따로다. 그 밖의 동작과 기본값은 같다
  assert.notEqual(a.driver, b.driver);
  assert.deepEqual(a.defaults, b.defaults);
  assert.equal(a.labelFeed, b.labelFeed);
  assert.notEqual(a.label, b.label);
  // 잘못 골랐을 때 알아차리게 하는 말이 서로를 가리킨다
  assert.match(a.modelHint, /304dpi/);
  assert.match(b.modelHint, /203dpi/);
});

test('해상도를 안 적은 프린터는 203dpi (8 dots/mm)', () => {
  for (const p of PRINTERS.filter(x => x.dotsPerMm == null)) {
    assert.deepEqual(headFor(p), { headDots: p.headDots, dotsPerMm: 8 }, p.id);
  }
  assert.deepEqual(PRINTERS.filter(x => x.dotsPerMm != null).map(x => x.id), ['peripage', 'peripage304']);
  assert.equal(headFor(printerById('m220')).headDots, 576, 'M220 은 203dpi 로 576점 = 72mm');
});

test('PeriPage 304dpi 작업: 한 줄 72바이트로 나가고, 이으면 원본 그림', async () => {
  const bm = stripes(576, BLOCK_ROWS + 20);
  const fake = fakePeriPage();
  const session = await open(fake);
  assert.deepEqual(await session.print(bm, { feedAfterDots: 144 }), { acknowledged: true });
  const parsed = parseStream(fake.all);
  assert.equal(parsed.rowBytes, 72);
  assert.deepEqual(parsed.blockRows, [BLOCK_ROWS, 20]);
  assert.deepEqual(parsed.raster, Array.from(bm.data));
  assert.equal(parsed.feed, 144);
});
