/**
 * Phomemo M220 인쇄 절차 (전송 수단과 무관).
 *
 * port = { write(bytes): Promise, onStatus(fn), onCredits(fn) } 만 있으면 된다.
 * 실제로는 Web Bluetooth(p50Ble.js 의 BleLabelPrinter)가, 테스트에서는 가짜 포트가 들어온다.
 *
 * 이 프린터는 흐름 제어가 없어서 정해진 크기로 잘라 정해진 간격으로 보낸다.
 * 한 장을 보낸 뒤에는 프린터의 완료 알림(1A 0F 0C)을 기다렸다가 다음 장을 보낸다
 * → 프린터 안에 장이 쌓이지 않아서, 취소하면 보내던 장에서 멈춘다.
 */
import { buildJob, readPrintReply, printWaitMs, CHUNK_SIZE, CHUNK_GAP_MS } from './phomemoProtocol.js';
import { chunkBytes, concatBytes } from './p50Protocol.js';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export class PhomemoSession {
  #port;
  #opts;
  #reply = null;        // 기다리는 사람이 없을 때 먼저 온 알림
  #waiter = null;
  #tail = [];           // 알림이 두 번에 나뉘어 올 때를 위한 앞 조각의 끝 2바이트

  /** @param opts 테스트에서 대기 시간을 줄이기 위한 값들 */
  constructor(port, opts = {}) {
    this.#port = port;
    this.#opts = {
      chunkGapMs: CHUNK_GAP_MS,
      waitMs: printWaitMs,      // (행 수) → 완료 알림을 기다리는 가장 긴 시간
      settleMs: 500,            // 완료 뒤 다음 장을 보내기 전에 쉬는 시간 (프린터가 완전히 멈추도록)
      ...opts,
    };
    // 완료 알림은 FF03 으로 온다. 펌웨어에 따라 FF01 로 올 수도 있어 둘 다 듣는다
    const onNotify = (bytes) => {
      const joined = Uint8Array.from([...this.#tail, ...bytes]);
      this.#tail = Array.from(joined.slice(-2));
      const reply = readPrintReply(joined);
      if (!reply) return;
      this.#tail = [];
      const waiter = this.#waiter;
      this.#waiter = null;
      if (waiter) waiter(reply);
      else this.#reply = reply;
    };
    port.onCredits(onNotify);
    port.onStatus(onNotify);
  }

  /** 연결 직후에 할 일이 없다 (다른 프린터와 모양을 맞추려고 둔다) */
  async handshake() {}

  async #writeAll(bytes, onChunk) {
    for (const chunk of chunkBytes(bytes, CHUNK_SIZE)) {
      await this.#port.write(chunk);
      onChunk?.(chunk.length);
      if (this.#opts.chunkGapMs > 0) await sleep(this.#opts.chunkGapMs);
    }
  }

  /** 완료 알림을 기다린다 → 'done' | 'cancelled' | 'timeout'. 취소로는 끊지 않는다 (이미 보낸 장이라 끝까지 나온다) */
  #waitForReply(ms) {
    if (this.#reply) {
      const reply = this.#reply;
      this.#reply = null;
      return Promise.resolve(reply);
    }
    return new Promise((resolve) => {
      const finish = (reply) => { clearTimeout(timer); resolve(reply); };
      const timer = setTimeout(() => {
        if (this.#waiter === finish) this.#waiter = null;
        resolve('timeout');
      }, ms);
      this.#waiter = finish;
    });
  }

  /**
   * 비트맵을 인쇄한다.
   * 취소는 장 사이에서만 본다: 그림을 보내다 끊으면 프린터가 나머지 데이터를 기다리는 상태로 남는다.
   *
   * @param {'label'|'plain'} options.dialect  명령 방식 (phomemoProtocol.js)
   * @returns {{ acknowledged: boolean }} 모든 장에 대해 프린터가 "다 찍었다"고 알렸는지
   * @throws 프린터가 작업을 거부했다고 알리면(1A 0B B8) 그 장에서 멈춘다
   */
  async print(bitmap, { dialect, density, paper = 'continuous', copies = 1, feedAfterDots = 0, signal, onProgress, onSheetSent } = {}) {
    const job = buildJob(bitmap, { dialect, density, paper, feedAfterDots });
    const sheet = concatBytes([job.head, ...job.rasters, job.tail]);
    const count = Math.max(1, Math.round(copies) || 1);
    const total = sheet.length * count;
    let sent = 0;
    let acknowledged = true;

    for (let copy = 1; copy <= count; copy++) {
      signal?.throwIfAborted();
      this.#reply = null;
      this.#tail = [];
      await this.#writeAll(sheet, (n) => {
        sent += n;
        onProgress?.({ phase: 'transfer', sent, total, copy, copies: count });
      });

      onProgress?.({ phase: 'printing', sent, total, copy, copies: count });
      const reply = await this.#waitForReply(this.#opts.waitMs(job.rows));
      // 거부당한 장은 나오지 않았다 → 보낸 장으로 세지 않고 멈춘다 (남은 장은 대기열에서 이어 찍는다)
      if (reply === 'cancelled') throw new Error('프린터가 인쇄를 받지 않았습니다. 용지와 덮개를 확인해 주세요.');
      if (reply !== 'done') acknowledged = false;
      onSheetSent?.();
      if (this.#opts.settleMs > 0) await sleep(this.#opts.settleMs);
    }

    onProgress?.({ phase: 'done', sent: total, total, copy: count, copies: count });
    return { acknowledged };
  }
}
