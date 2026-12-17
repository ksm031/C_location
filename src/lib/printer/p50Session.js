/**
 * P50 인쇄 절차 (전송 수단과 무관).
 *
 * port = { write(bytes): Promise, onStatus(fn), onCredits(fn) } 만 있으면 된다.
 * 실제로는 Web Bluetooth(p50Ble.js)가, 테스트에서는 가짜 포트가 들어온다.
 */
import {
  buildJob, chunkBytes, readGrant, isDoneReply, printDurationMs,
  setBluetoothType, getBattery, getFirmware, decodeBattery, decodeText,
  CHUNK_SIZE, DELAY_WITH_CREDITS_MS, DELAY_WITHOUT_CREDITS_MS,
} from './p50Protocol.js';
import { appendBlankRows } from './bitmap.js';

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (ms <= 0) return resolve();
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

/**
 * 크레딧 기반 흐름 제어.
 * 프린터 안쪽 버퍼가 작아서, 받을 준비가 됐다는 신호(크레딧) 없이 보내면 조용히 버려진다.
 *
 * 멈춤 방지 두 가지:
 *  - 크레딧 알림을 한 번도 못 봤으면 흐름 제어가 없는 기기로 보고 고정 간격으로 보낸다.
 *  - 오다가 끊기면 timeoutMs 뒤 1개 있다고 치고 진행한다 (영영 멈추는 것보다 낫다).
 */
export class CreditWindow {
  #credits = 0;
  #seen = false;
  #waiters = [];
  #parse;
  #delayWithMs;
  #delayWithoutMs;

  /**
   * @param {object} opts
   * @param {function} opts.parse  알림 바이트 → { add: n } | { set: n } | null (프린터마다 다르다)
   * @param {number} opts.delayWithCreditsMs     크레딧이 오는 중일 때 쓰기 사이 간격
   * @param {number} opts.delayWithoutCreditsMs  크레딧을 한 번도 못 봤을 때의 간격
   */
  constructor({
    parse = readGrant,
    delayWithCreditsMs = DELAY_WITH_CREDITS_MS,
    delayWithoutCreditsMs = DELAY_WITHOUT_CREDITS_MS,
  } = {}) {
    this.#parse = parse;
    this.#delayWithMs = delayWithCreditsMs;
    this.#delayWithoutMs = delayWithoutCreditsMs;
  }

  get seen() { return this.#seen; }
  get delayMs() { return this.#seen ? this.#delayWithMs : this.#delayWithoutMs; }

  onNotify(bytes) {
    const grant = this.#parse(bytes);
    if (grant) this.#apply(grant);
  }

  /** 알림을 놓쳤을 때 쓰는 가정값: n 개가 더 있다고 친다 */
  assume(n) { this.#apply({ add: n }); }

  #apply(grant) {
    this.#seen = true;
    if ('set' in grant) this.#credits = grant.set;
    else this.#credits += grant.add;
    while (this.#credits > 0 && this.#waiters.length > 0) {
      this.#credits--;
      this.#waiters.shift()();
    }
  }

  async acquire({ timeoutMs = 1000, signal } = {}) {
    signal?.throwIfAborted();
    if (!this.#seen) return;
    if (this.#credits > 0) { this.#credits--; return; }
    await new Promise((resolve, reject) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.#waiters = this.#waiters.filter(w => w !== finish);
        resolve();
      };
      const onAbort = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.#waiters = this.#waiters.filter(w => w !== finish);
        reject(signal.reason);
      };
      const timer = setTimeout(finish, timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#waiters.push(finish);
    });
  }
}

export class P50Session {
  #port;
  #credits = new CreditWindow();
  #pendingReply = null;   // 조회 응답 대기 (요청 번호가 없어 '다음 알림'을 받는다)
  #doneWaiter = null;     // 작업 완료(OK) 대기
  #doneLatched = false;   // 기다리기 전에 먼저 온 OK
  #streaming = false;     // 작업을 보내는 중에 온 OK 는 이 작업의 것이 아니다
  #opts;

  /**
   * @param port
   * @param opts 테스트에서 대기 시간을 줄이기 위한 값들
   */
  constructor(port, opts = {}) {
    this.#port = port;
    this.#opts = { queryTimeoutMs: 1200, minDoneTimeoutMs: 5000, creditTimeoutMs: 1000, ...opts };
    port.onCredits((bytes) => this.#credits.onNotify(bytes));
    port.onStatus((bytes) => {
      if (isDoneReply(bytes) && !this.#streaming) {
        const done = this.#doneWaiter;
        this.#doneWaiter = null;
        if (done) done(true);
        else this.#doneLatched = true;
      }
      const pending = this.#pendingReply;
      this.#pendingReply = null;
      pending?.(bytes);
    });
  }

  get hasFlowControl() { return this.#credits.seen; }

  /** 연결 직후 한 번 */
  async handshake() {
    await this.#port.write(setBluetoothType());
  }

  /** 명령을 보내고 다음 알림을 응답으로 받는다. 무응답이면 null */
  async query(command) {
    const reply = new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.#pendingReply === handler) this.#pendingReply = null;
        resolve(null);
      }, this.#opts.queryTimeoutMs);
      const handler = (bytes) => { clearTimeout(timer); resolve(bytes); };
      this.#pendingReply = handler;
    });
    await this.#port.write(command);
    return reply;
  }

  async battery()  { return decodeBattery(await this.query(getBattery())); }
  async firmware() { return decodeText(await this.query(getFirmware())); }

  /**
   * 비트맵을 인쇄한다.
   * @returns {{ acknowledged: boolean }} 프린터가 마지막 장까지 "OK" 로 답했는지.
   *          false 여도 인쇄는 됐을 수 있다 — 호출 쪽이 경고로 보여준다.
   */
  async print(bitmap, { paper = 'continuous', density, copies = 1, feedAfterDots = 0, signal, onProgress, onSheetSent } = {}) {
    const image = appendBlankRows(bitmap, feedAfterDots);
    const { stream, epilogue } = buildJob(image, { paper, density });
    const chunks = chunkBytes(stream, CHUNK_SIZE);
    const total = stream.length * copies;
    let sent = 0;
    let acknowledged = true;

    for (let copy = 1; copy <= copies; copy++) {
      signal?.throwIfAborted();
      this.#doneLatched = false;
      this.#streaming = true;
      try {
        for (let i = 0; i < chunks.length; i++) {
          signal?.throwIfAborted();
          await this.#credits.acquire({ timeoutMs: this.#opts.creditTimeoutMs, signal });
          await this.#port.write(chunks[i]);
          // 마지막 청크부터는 프린터가 작업 전체를 가졌으므로 OK 가 올 수 있다
          if (i === chunks.length - 1) this.#streaming = false;
          sent += chunks[i].length;
          onProgress?.({ phase: 'transfer', sent, total, copy, copies });
          await sleep(this.#credits.delayMs, signal);
        }
      } finally {
        this.#streaming = false;
      }

      await this.#credits.acquire({ timeoutMs: this.#opts.creditTimeoutMs, signal });
      await this.#port.write(epilogue);

      // 다음 장을 보내기 전에 이번 장이 끝나기를 기다린다 (겹치면 뒤 작업이 버려진다)
      onProgress?.({ phase: 'printing', sent, total, copy, copies });
      const ok = await this.#waitForDone(printDurationMs(image.heightDots), signal);
      if (!ok) acknowledged = false;
      onSheetSent?.();
    }

    onProgress?.({ phase: 'done', sent: total, total, copy: copies, copies });
    return { acknowledged };
  }

  #waitForDone(expectedMs, signal) {
    signal?.throwIfAborted();
    if (this.#doneLatched) { this.#doneLatched = false; return Promise.resolve(true); }
    return new Promise((resolve, reject) => {
      const finish = (ok) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (this.#doneWaiter === finish) this.#doneWaiter = null;
        resolve(ok);
      };
      const onAbort = () => {
        clearTimeout(timer);
        if (this.#doneWaiter === finish) this.#doneWaiter = null;
        reject(signal.reason);
      };
      const timer = setTimeout(() => finish(false), Math.max(this.#opts.minDoneTimeoutMs, expectedMs));
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#doneWaiter = finish;
    });
  }
}
