import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBitmap } from '../src/lib/printer/bitmap.js';
import {
  cmdSpeed, cmdDensity, cmdMedia, cmdFooter, cmdHeat, readPrintReply, printWaitMs, buildJob,
  HEAD_DOTS, MAX_RASTER_ROWS, CHUNK_SIZE, NAME_PREFIXES, ADVERTISED_SERVICE, PLAIN_LABEL_FEED_DOTS,
} from '../src/lib/printer/phomemoProtocol.js';
import { PhomemoSession } from '../src/lib/printer/phomemoSession.js';
import { PRINTERS, printerById, dialectFor, labelFeedFor } from '../src/lib/printer/printers.js';
import { labelPaperPlan } from '../src/lib/label/labelPaper.js';
import { clampWidthDots } from '../src/lib/label/renderLabel.js';

const hex = (bytes) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ');

/** 줄마다 다른 값이 들어간 그림 (순서가 섞이면 바로 드러난다) */
function stripes(widthDots, heightDots) {
  const bm = createBitmap(widthDots, heightDots);
  for (let y = 0; y < heightDots; y++) bm.data.fill((y % 255) + 1, y * bm.rowBytes, (y + 1) * bm.rowBytes);
  return bm;
}

/** 받은 바이트를 프린터처럼 해석한다 (쓰기 경계와 무관하게, 전부 이어 붙인 뒤에) */
function parseStream(bytes) {
  const out = { order: [], speed: [], density: [], media: [], rasterRows: [], rowBytes: 0, raster: [], feed: 0 };
  let i = 0;
  while (i < bytes.length) {
    const [a, b, c, d] = [bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]];
    if (a === 0x1b && b === 0x4e && c === 0x0d) { out.speed.push(d); out.order.push('speed'); i += 4; continue; }
    if (a === 0x1b && b === 0x4e && c === 0x04) { out.density.push(d); out.order.push('density'); i += 4; continue; }
    if (a === 0x1f && b === 0x11) { out.media.push(c); out.order.push('media'); i += 3; continue; }
    if (a === 0x1f && b === 0xf0) {
      assert.equal(hex(bytes.slice(i, i + 8)), '1f f0 05 00 1f f0 03 00');
      out.order.push('footer'); i += 8; continue;
    }
    if (a === 0x1b && b === 0x40) { out.order.push('init'); i += 2; continue; }
    if (a === 0x1b && b === 0x37) { assert.equal(hex(bytes.slice(i, i + 5)), '1b 37 07 64 64'); out.order.push('heat'); i += 5; continue; }
    if (a === 0x1b && b === 0x4a) { out.feed += c; out.order.push('feed'); i += 3; continue; }
    if (a === 0x1d && b === 0x76 && c === 0x30 && d === 0x00) {
      const x = bytes[i + 4] | (bytes[i + 5] << 8);
      const y = bytes[i + 6] | (bytes[i + 7] << 8);
      out.rowBytes = x;
      out.rasterRows.push(y);
      out.raster.push(...bytes.slice(i + 8, i + 8 + x * y));
      out.order.push('raster');
      i += 8 + x * y;
      continue;
    }
    throw new Error(`해석할 수 없는 바이트 0x${a.toString(16)} (위치 ${i})`);
  }
  return out;
}

const jobBytes = (job) => Uint8Array.from([...job.head, ...job.rasters.flatMap(r => [...r]), ...job.tail]);

/**
 * 가짜 프린터. 맺음(또는 'plain' 방식의 이송)까지 받으면 알림을 보낸다.
 *   reply    'done' | 'cancelled' | 'none' | 'split'(알림이 두 조각으로 나뉘어 온다) | 'ff01'(FF01 로 온다)
 */
function fakeM220({ reply = 'done' } = {}) {
  const writes = [];
  const all = [];
  let onStatus = () => {};
  let onCredits = () => {};
  let sheets = 0;
  const endsSheet = () => {
    const n = all.length;
    const footer = n >= 8 && hex(all.slice(n - 8)) === '1f f0 05 00 1f f0 03 00';
    const feed = n >= 3 && all[n - 3] === 0x1b && all[n - 2] === 0x4a;
    return footer || feed;
  };
  const port = {
    onStatus: (fn) => { onStatus = fn; },
    onCredits: (fn) => { onCredits = fn; },
    async write(bytes) {
      const copy = Uint8Array.from(bytes);
      writes.push(copy);
      all.push(...copy);
      if (!endsSheet()) return;
      sheets++;
      setTimeout(() => {
        if (reply === 'done') onCredits(Uint8Array.of(0x1a, 0x0f, 0x0c));
        if (reply === 'ff01') onStatus(Uint8Array.of(0x1a, 0x0f, 0x0c));
        if (reply === 'cancelled') onCredits(Uint8Array.of(0x1a, 0x0b, 0xb8));
        if (reply === 'split') { onCredits(Uint8Array.of(0x1a, 0x04, 0x50, 0x1a)); onCredits(Uint8Array.of(0x0f, 0x0c)); }
      }, 1);
    },
  };
  return { port, writes, all, get sheets() { return sheets; } };
}

const FAST = { chunkGapMs: 0, waitMs: () => 60, settleMs: 0 };

// ── 명령 바이트 ──────────────────────────────────────────────────────────────

test('M220 명령: 속도 · 진하기 · 용지 종류 · 맺음 · 열 설정', () => {
  assert.equal(hex(cmdSpeed()), '1b 4e 0d 05');
  assert.equal(hex(cmdSpeed(9)), '1b 4e 0d 05', '범위를 넘으면 5');
  assert.equal(hex(cmdDensity(10)), '1b 4e 04 0a');
  assert.equal(hex(cmdDensity(99)), '1b 4e 04 0f', '범위를 넘으면 15');
  assert.equal(hex(cmdDensity(0)), '1b 4e 04 01');
  assert.equal(hex(cmdDensity(undefined)), '1b 4e 04 0a', '값이 없으면 기본 10');
  assert.equal(hex(cmdDensity('x')), '1b 4e 04 0a');
  assert.equal(hex(cmdMedia('gap')), '1f 11 0a', '틈 있는 라벨');
  assert.equal(hex(cmdMedia('continuous')), '1f 11 0b', '연속 용지');
  assert.equal(hex(cmdFooter()), '1f f0 05 00 1f f0 03 00');
  assert.equal(hex(cmdHeat()), '1b 37 07 64 64');
});

test('M220 알림 해석: 1A 0F 0C = 완료, 1A 0B B8 = 거부, 그 밖은 무시', () => {
  assert.equal(readPrintReply(Uint8Array.of(0x1a, 0x0f, 0x0c)), 'done');
  assert.equal(readPrintReply(Uint8Array.of(0x1a, 0x0b, 0xb8)), 'cancelled');
  assert.equal(readPrintReply(Uint8Array.of(0x1a, 0x04, 0x50, 0x1a, 0x0f, 0x0c)), 'done', '다른 알림과 묶여 와도 찾는다');
  assert.equal(readPrintReply(Uint8Array.of(0x1a, 0x04, 0x50)), null, '배터리 알림');
  assert.equal(readPrintReply(Uint8Array.of(0x1a, 0x0f)), null, '잘린 알림');
  assert.equal(readPrintReply(null), null);
});

test('M220 대기 시간: 짧은 라벨도 2.5초, 긴 라벨은 행 수만큼 늘어난다', () => {
  assert.equal(printWaitMs(240), 3100);
  assert.equal(printWaitMs(10), 2500);
  assert.ok(printWaitMs(1200) > printWaitMs(240));
});

// ── 작업 만들기 ──────────────────────────────────────────────────────────────

test('M220 스티커 한 장: 속도 · 진하기 · 용지(틈) → 그림 명령 하나 → 맺음. 이송 명령은 없다', () => {
  const bm = stripes(HEAD_DOTS, 240);
  const got = parseStream(jobBytes(buildJob(bm, { density: 12, paper: 'gap', feedAfterDots: 96 })));
  assert.deepEqual(got.order, ['speed', 'density', 'media', 'raster', 'footer']);
  assert.deepEqual(got.speed, [5]);
  assert.deepEqual(got.density, [12]);
  assert.deepEqual(got.media, [0x0a]);
  assert.equal(got.rowBytes, 72, '한 줄 72바이트 = 576 dots');
  assert.deepEqual(got.rasterRows, [240], '스티커에는 뒤 여백을 붙이지 않는다 (프린터가 틈을 찾는다)');
  assert.deepEqual(Uint8Array.from(got.raster), bm.data);
});

test('M220 연속 용지: 용지 종류는 연속, 뒤 여백은 흰 행으로 그림에 붙인다', () => {
  const bm = stripes(HEAD_DOTS, 300);
  const got = parseStream(jobBytes(buildJob(bm, { paper: 'continuous', feedAfterDots: 96 })));
  assert.deepEqual(got.order, ['speed', 'density', 'media', 'raster', 'footer']);
  assert.deepEqual(got.media, [0x0b]);
  assert.deepEqual(got.rasterRows, [396]);
  assert.deepEqual(Uint8Array.from(got.raster.slice(0, bm.data.length)), bm.data);
  assert.ok(got.raster.slice(bm.data.length).every(b => b === 0), '붙인 행은 흰색');
  assert.equal(got.feed, 0);
});

test('M220 긴 라벨: 그림 명령 하나에 1200행까지만 담는다', () => {
  const bm = stripes(HEAD_DOTS, MAX_RASTER_ROWS * 2 + 50);
  const job = buildJob(bm, { paper: 'continuous' });
  const got = parseStream(jobBytes(job));
  assert.deepEqual(got.rasterRows, [1200, 1200, 50]);
  assert.deepEqual(Uint8Array.from(got.raster), bm.data, '이으면 원본 그림');
  assert.equal(job.rows, 2450);
});

test('M220 일반 방식: 초기화 · 열 설정 → 그림 → 이송 (스티커는 4mm, 연속 용지는 뒤 여백만큼)', () => {
  const bm = stripes(HEAD_DOTS, 240);
  const label = parseStream(jobBytes(buildJob(bm, { dialect: 'plain', paper: 'gap', feedAfterDots: 96 })));
  assert.deepEqual(label.order, ['init', 'heat', 'raster', 'feed']);
  assert.equal(label.feed, PLAIN_LABEL_FEED_DOTS);
  assert.deepEqual(label.rasterRows, [240]);
  const roll = parseStream(jobBytes(buildJob(bm, { dialect: 'plain', paper: 'continuous', feedAfterDots: 300 })));
  assert.deepEqual(roll.order, ['init', 'heat', 'raster', 'feed', 'feed']);
  assert.equal(roll.feed, 300);
  assert.deepEqual(roll.rasterRows, [240], '일반 방식은 흰 행을 붙이지 않는다');
});

// ── 전송 ─────────────────────────────────────────────────────────────────────

test('M220 인쇄: 128바이트 이하로 잘라 순서대로 보내고, 완료 알림을 받으면 acknowledged', async () => {
  const fake = fakeM220();
  const session = new PhomemoSession(fake.port, FAST);
  await session.handshake();
  const bm = stripes(HEAD_DOTS, 240);
  const progress = [];
  const result = await session.print(bm, { paper: 'gap', density: 8, onProgress: p => progress.push(p.phase) });
  assert.deepEqual(result, { acknowledged: true });
  assert.ok(fake.writes.every(w => w.length <= CHUNK_SIZE));
  assert.ok(fake.writes.length > 100, '한 장 = 17KB 남짓 → 백여 번에 나눠 쓴다');
  const got = parseStream(Uint8Array.from(fake.all));
  assert.deepEqual(got.order, ['speed', 'density', 'media', 'raster', 'footer']);
  assert.deepEqual(Uint8Array.from(got.raster), bm.data);
  assert.equal(progress.at(0), 'transfer');
  assert.equal(progress.at(-2), 'printing');
  assert.equal(progress.at(-1), 'done');
});

test('M220 인쇄: 쓰기 사이를 띄운다 (흐름 제어가 없는 프린터)', async () => {
  const fake = fakeM220();
  const session = new PhomemoSession(fake.port, { ...FAST, chunkGapMs: 5 });
  const started = Date.now();
  await session.print(stripes(HEAD_DOTS, 16), { paper: 'gap' });   // 약 1.2KB → 10번 쓰기
  assert.ok(fake.writes.length >= 9);
  assert.ok(Date.now() - started >= (fake.writes.length - 1) * 4, '쓰기마다 쉰다');
});

test('M220 인쇄: 여러 장은 한 장씩 — 앞 장의 완료 알림을 받은 뒤에 다음 장을 보낸다', async () => {
  const fake = fakeM220();
  const session = new PhomemoSession(fake.port, FAST);
  const sheetsWhenCounted = [];
  const result = await session.print(stripes(HEAD_DOTS, 40), {
    paper: 'gap', copies: 3, onSheetSent: () => sheetsWhenCounted.push(fake.sheets),
  });
  assert.equal(result.acknowledged, true);
  assert.deepEqual(sheetsWhenCounted, [1, 2, 3], '센 시점에 프린터가 받은 장 수 = 센 장 수 (쌓이지 않는다)');
  const got = parseStream(Uint8Array.from(fake.all));
  assert.equal(got.order.filter(o => o === 'footer').length, 3);
  assert.deepEqual(got.rasterRows, [40, 40, 40]);
});

test('M220 인쇄: 알림이 두 조각으로 나뉘어 오거나 FF01 로 와도 완료로 읽는다', async () => {
  for (const reply of ['split', 'ff01']) {
    const fake = fakeM220({ reply });
    const session = new PhomemoSession(fake.port, { ...FAST, waitMs: () => 500 });
    const started = Date.now();
    const result = await session.print(stripes(HEAD_DOTS, 16), { paper: 'gap' });
    assert.equal(result.acknowledged, true, reply);
    assert.ok(Date.now() - started < 400, `${reply}: 시간 초과까지 기다리지 않는다`);
  }
});

test('M220 인쇄: 완료 알림이 없으면 정해진 시간만큼 기다렸다가 넘어가고 acknowledged=false', async () => {
  const fake = fakeM220({ reply: 'none' });
  const session = new PhomemoSession(fake.port, { ...FAST, waitMs: () => 40 });
  const started = Date.now();
  let counted = 0;
  const result = await session.print(stripes(HEAD_DOTS, 16), { paper: 'gap', copies: 2, onSheetSent: () => counted++ });
  assert.equal(result.acknowledged, false);
  assert.equal(counted, 2, '보낸 장으로는 센다');
  assert.equal(fake.sheets, 2);
  assert.ok(Date.now() - started >= 70, '장마다 기다린다');
});

test('M220 인쇄: 프린터가 거부하면 그 장은 세지 않고 멈춘다', async () => {
  const fake = fakeM220({ reply: 'cancelled' });
  const session = new PhomemoSession(fake.port, FAST);
  let counted = 0;
  await assert.rejects(
    session.print(stripes(HEAD_DOTS, 16), { paper: 'gap', copies: 3, onSheetSent: () => counted++ }),
    /용지와 덮개/,
  );
  assert.equal(counted, 0);
  assert.equal(fake.sheets, 1, '다음 장은 보내지 않는다');
});

test('M220 인쇄: 취소는 장 사이에서만 — 보내던 장은 끝까지 보낸다', async () => {
  const fake = fakeM220();
  const session = new PhomemoSession(fake.port, FAST);
  const abort = new AbortController();
  let counted = 0;
  const run = session.print(stripes(HEAD_DOTS, 40), {
    paper: 'gap', copies: 5, signal: abort.signal,
    onProgress: ({ phase, copy }) => { if (phase === 'transfer' && copy === 2) abort.abort(); },
    onSheetSent: () => counted++,
  });
  await assert.rejects(run, { name: 'AbortError' });
  assert.equal(counted, 2, '둘째 장을 보내는 중에 취소 → 둘째 장까지 나온다');
  assert.equal(fake.sheets, 2);
  const got = parseStream(Uint8Array.from(fake.all));   // 잘린 명령이 없어야 끝까지 해석된다
  assert.equal(got.order.at(-1), 'footer');
});

test('M220 인쇄: 시작 전에 이미 취소됐으면 아무것도 보내지 않는다', async () => {
  const fake = fakeM220();
  const session = new PhomemoSession(fake.port, FAST);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(session.print(stripes(HEAD_DOTS, 16), { signal: abort.signal }), { name: 'AbortError' });
  assert.equal(fake.writes.length, 0);
});

test('M220 인쇄: 쓰기 오류는 그대로 올라온다', async () => {
  const fake = fakeM220();
  let n = 0;
  const write = fake.port.write;
  fake.port.write = async (bytes) => { if (++n === 3) throw new Error('GATT 끊김'); return write(bytes); };
  const session = new PhomemoSession(fake.port, FAST);
  await assert.rejects(session.print(stripes(HEAD_DOTS, 40), { paper: 'gap' }), /GATT 끊김/);
});

// ── 프린터 목록 ──────────────────────────────────────────────────────────────

test('프린터 목록: M220 은 BLE · 헤드 576 dots · 틈은 프린터가 감지 · 명령 방식 두 가지', () => {
  const m = printerById('m220');
  assert.equal(m.label, 'Phomemo M220');
  assert.equal(m.link, 'ble');
  assert.equal(m.headDots, 576);
  assert.equal(m.labelFeed, 'sensor');
  assert.equal(labelFeedFor(m, m.defaults), 'sensor');
  assert.deepEqual(m.density, { min: 1, max: 15 });
  assert.deepEqual(m.dialects.map(d => d.id), ['label', 'plain']);
  assert.equal(dialectFor(m, m.defaults), 'label');
  assert.equal(dialectFor(m, { dialect: 'plain' }), 'plain');
  assert.equal(dialectFor(m, { dialect: '옛 값' }), 'label', '모르는 값이면 기본');
  assert.equal(dialectFor(printerById('p50'), {}), undefined, '고를 수 없는 프린터');
  assert.deepEqual(NAME_PREFIXES, ['M220']);
  assert.equal(ADVERTISED_SERVICE, 0xaf30);
  assert.equal(PRINTERS.filter(p => p.id === 'm220').length, 1);
});

test('M220 기본 설정: 50mm 스티커를 폭 끝까지, 30mm 한 장 전체를 그림으로', () => {
  const m = printerById('m220');
  assert.equal(m.defaults.widthMm, 50);
  assert.equal(clampWidthDots(m.defaults.widthMm * 8), 400, '그리는 쪽도 48mm 를 넘는 폭을 받는다');
  assert.equal(clampWidthDots(999), 576);
  const plan = labelPaperPlan(m.defaults, m.labelFeed);
  assert.deepEqual({ paper: plan.paper, pageDots: plan.pageDots, topDots: plan.topDots, feedDots: plan.feedDots },
    { paper: 'gap', pageDots: 240, topDots: 0, feedDots: 0 });
});
