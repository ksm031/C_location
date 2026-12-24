/**
 * PeriPage A6 인쇄 절차 (전송 수단과 무관).
 *
 * port = { write(bytes): Promise, onStatus(fn), onCredits(fn) } 만 있으면 된다.
 * 실제로는 Web Bluetooth(p50Ble.js 의 BleLabelPrinter)가, 테스트에서는 가짜 포트가 들어온다.
 *
 * 흐름 제어: FF02 에 한 번 쓸 때마다 허용(크레딧) 하나를 쓰고, 프린터가 받으면 FF03 으로 돌려준다.
 * 허용 없이 밀어 넣으면 프린터 수신 버퍼가 넘쳐 그림이 깨진다.
 */
import {
  buildJob, cmdStart, readGrant, readPacketBytes, isEndReply, isSeekDoneReply,
  CHUNK_SIZE, ASSUMED_INITIAL_CREDITS,
} from './peripageProtocol.js';
import { chunkBytes } from './p50Protocol.js';
import { CreditWindow } from './p50Session.js';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export class PeriPageSession {
  #port;
  #credits;
  #packetBytes = CHUNK_SIZE;
  #firstGrant = null;       // 처음 받은 허용 개수 (못 받았으면 null)
  #grantWaiter = null;
  #windowReady = false;     // 연결당 한 번: 처음 허용량을 확인했는지
  #endWaiter = null;
  #endLatched = false;
  #seekPending = false;     // 다음 틈 찾기를 보냈고 아직 답을 못 받았다 → "OK" 도 끝으로 읽는다
  #opts;

  /**
   * @param port
   * @param opts 테스트에서 대기 시간을 줄이기 위한 값들
   */
  constructor(port, opts = {}) {
    this.#port = port;
    this.#opts = {
      initialGrantWaitMs: 400,   // 연결 직후 처음 허용량을 기다리는 시간
      firstGrantWaitMs: 800,     // 시작 명령을 쓴 뒤 허용이 돌아오기를 기다리는 시간
      creditTimeoutMs: 2000,     // 허용이 안 오면 이만큼 기다렸다가 하나 있다고 치고 보낸다
      endTimeoutMs: 8000,        // 끝 표시에 대한 응답(AA) 대기
      idleDelayMs: 40,           // 흐름 제어가 아예 없는 기기일 때 쓰기 사이 간격
      ...opts,
    };
    this.#credits = new CreditWindow({
      parse: readGrant,
      delayWithCreditsMs: 0,
      delayWithoutCreditsMs: this.#opts.idleDelayMs,
    });
    port.onCredits((bytes) => {
      const packet = readPacketBytes(bytes);
      if (packet) { this.#packetBytes = Math.min(CHUNK_SIZE, packet); return; }
      const grant = readGrant(bytes);
      if (!grant) return;
      if (this.#firstGrant === null) this.#firstGrant = grant.add;
      this.#credits.onNotify(bytes);
      const waiter = this.#grantWaiter;
      this.#grantWaiter = null;
      waiter?.();
    });
    port.onStatus((bytes) => {
      if (!isEndReply(bytes) && !(this.#seekPending && isSeekDoneReply(bytes))) return;
      this.#seekPending = false;
      const done = this.#endWaiter;
      this.#endWaiter = null;
      if (done) done(true);
      else this.#endLatched = true;
    });
  }

  get hasFlowControl() { return this.#credits.seen; }
  get packetBytes() { return this.#packetBytes; }

  /** 연결 직후 한 번: 프린터가 구독 직후에 보내는 처음 허용량을 잠깐 기다린다 */
  async handshake() {
    await this.#waitForGrant(this.#opts.initialGrantWaitMs);
  }

  #waitForGrant(ms) {
    if (this.#firstGrant !== null) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.#grantWaiter === finish) this.#grantWaiter = null;
        resolve();
      }, ms);
      const finish = () => { clearTimeout(timer); resolve(); };
      this.#grantWaiter = finish;
    });
  }

  /**
   * 처음 허용량을 확정한다 (연결당 한 번).
   *
   * 브라우저가 구독 직후의 처음 허용 알림을 놓치는 일이 있다 (분석 자료의 브라우저 실측).
   * 그때는 짧은 시작 명령을 한 번 쓰면 그 뒤로 알림이 오기 시작한다. 돌아온 것이
   *   - 1 이면: 처음 알림은 잃어버린 것 → 알려진 처음 허용량이 있다고 가정해 나머지를 채운다
   *   - 2 이상이면: 늦게 온 처음 알림 → 방금 쓴 한 번을 뺀다
   *   - 없으면: 흐름 제어가 없는 기기로 보고 고정 간격으로 보낸다
   */
  async #ensureWindow() {
    if (this.#windowReady) return;
    this.#windowReady = true;
    if (this.#firstGrant !== null) return;
    await this.#port.write(cmdStart());
    await this.#waitForGrant(this.#opts.firstGrantWaitMs);
    if (this.#firstGrant === null) return;
    this.#credits.assume(this.#firstGrant <= 1 ? ASSUMED_INITIAL_CREDITS - 1 : -1);
  }

  /** 허용 하나를 쓰고 한 번 쓴다. 중간에 끊지 않는다 (취소는 블록 사이에서만 본다) */
  async #write(bytes) {
    await this.#credits.acquire({ timeoutMs: this.#opts.creditTimeoutMs });
    await this.#port.write(bytes);
    if (this.#credits.delayMs > 0) await sleep(this.#credits.delayMs);
  }

  async #writeAll(bytes, onChunk) {
    for (const chunk of chunkBytes(bytes, this.#packetBytes)) {
      await this.#write(chunk);
      onChunk?.(chunk.length);
    }
  }

  /**
   * 비트맵을 인쇄한다.
   * @param {'continuous'|'gap'} options.paper  'gap' = (실험) 그림 뒤에 프린터가 다음 틈을 찾게 한다
   * @returns {{ acknowledged: boolean }} 프린터가 끝 표시까지 받았다고 답했는지 (AA, 틈 찾기를 시켰으면 OK 도).
   *          true 여도 "다 받았다"는 뜻이지 종이가 나왔다는 보장은 아니다.
   */
  async print(bitmap, { density, copies = 1, feedAfterDots = 0, paper = 'continuous', signal, onProgress, onSheetSent } = {}) {
    const job = buildJob(bitmap, { density, feedAfterDots, paper });
    const count = Math.max(1, Math.round(copies) || 1);
    const perCopy = job.blocks.reduce((n, b) => n + b.length, 0);
    const total = perCopy * count;
    let sent = 0;
    let acknowledged = true;

    signal?.throwIfAborted();
    await this.#ensureWindow();
    await this.#writeAll(job.setup);

    for (let copy = 1; copy <= count; copy++) {
      this.#endLatched = false;
      let started = false;
      for (const block of job.blocks) {
        if (signal?.aborted) {
          // 찍다 말았으면 거기서 용지를 내보내고 작업을 닫는다 → 프린터가 깨끗한 상태로 남는다
          if (started) await this.#writeAll(job.tail).catch(() => {});
          signal.throwIfAborted();
        }
        started = true;
        await this.#writeAll(block, (n) => {
          sent += n;
          onProgress?.({ phase: 'transfer', sent, total, copy, copies: count });
        });
      }
      this.#seekPending = paper === 'gap';
      await this.#writeAll(job.tail);

      onProgress?.({ phase: 'printing', sent, total, copy, copies: count });
      const ok = await this.#waitForEnd(signal).finally(() => { this.#seekPending = false; });
      if (!ok) acknowledged = false;
      onSheetSent?.();
    }

    onProgress?.({ phase: 'done', sent: total, total, copy: count, copies: count });
    return { acknowledged };
  }

  #waitForEnd(signal) {
    signal?.throwIfAborted();
    if (this.#endLatched) { this.#endLatched = false; return Promise.resolve(true); }
    return new Promise((resolve, reject) => {
      const finish = (ok) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (this.#endWaiter === finish) this.#endWaiter = null;
        resolve(ok);
      };
      const onAbort = () => {
        clearTimeout(timer);
        if (this.#endWaiter === finish) this.#endWaiter = null;
        reject(signal.reason);
      };
      const timer = setTimeout(() => finish(false), this.#opts.endTimeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#endWaiter = finish;
    });
  }
}
