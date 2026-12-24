/**
 * Web Bluetooth 로 P50 에 연결한다. (같은 계열인 PeriPage 도 이 연결 코드를 쓴다 → peripageBle.js)
 *
 * 설치하는 것은 없다 — 이 코드는 웹앱에 들어 있고 브라우저 탭 안에서 돈다.
 * 되는 곳: 안드로이드 크롬, PC 크롬/엣지. 아이폰은 사파리·크롬 모두 Web Bluetooth 가
 * 없어서 Bluefy 같은 전용 브라우저 앱으로 이 페이지를 열어야 한다.
 *
 * 프린터는 OS 블루투스 설정에 페어링하지 않는다 (BLE 전용이라 거기엔 뜨지도 않는다).
 */
import {
  SERVICE_UUID, CHAR_STATUS_UUID, CHAR_WRITE_UUID, CHAR_CREDITS_UUID, NAME_PREFIXES,
} from './p50Protocol.js';
import { P50Session } from './p50Session.js';

/** 'ok' | 'unsupported'(브라우저에 기능 없음) | 'insecure'(HTTPS 아님) */
export function bluetoothSupport() {
  if (typeof navigator === 'undefined' || !navigator.bluetooth) return 'unsupported';
  if (typeof window !== 'undefined' && !window.isSecureContext) return 'insecure';
  return 'ok';
}

export function isIOS() {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // 아이패드(데스크톱 모드)
}

/** 인쇄 후 이만큼 조용하면 연결을 끊는다 — BLE 는 한 번에 한 대만 붙어서 다른 사람이 못 쓴다 */
const IDLE_DISCONNECT_MS = 30_000;

const withTimeout = (promise, ms, message) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
]);

const toBytes = (dataView) =>
  new Uint8Array(dataView.buffer.slice(dataView.byteOffset, dataView.byteOffset + dataView.byteLength));

/**
 * FF00 서비스(FF01 응답 · FF02 쓰기 · FF03 흐름 제어)를 쓰는 프린터의 BLE 연결.
 * 프린터마다 다른 것은 광고 이름과 인쇄 절차(세션)뿐이다.
 */
export class BleLabelPrinter {
  #device = null;
  #session = null;
  #idleTimer = null;
  #busy = false;
  #namePrefixes;
  #advertisedServices;
  #createSession;

  /**
   * @param {object} opts
   * @param {string[]} opts.namePrefixes   선택 창에서 거를 광고 이름 접두어
   * @param {number[]} [opts.advertisedServices]  광고에 싣는 서비스 번호 — 이름이 달라도 이것이 맞으면 목록에 보인다
   * @param {function} opts.createSession  (port) → { handshake(), print(bitmap, opts), battery?() }
   */
  constructor({ namePrefixes, advertisedServices = [], createSession }) {
    this.#namePrefixes = namePrefixes;
    this.#advertisedServices = advertisedServices;
    this.#createSession = createSession;
  }

  /** 이번 페이지에서 고른 프린터 이름 (없으면 null) */
  get deviceName() { return this.#device?.name ?? null; }
  get connected() { return Boolean(this.#session && this.#device?.gatt?.connected); }

  /**
   * 프린터 고르기 (브라우저의 기기 선택 창).
   * 반드시 버튼을 누른 직후에 불러야 한다 — 브라우저가 사용자 동작 없이는 창을 안 띄운다.
   * 한 번 고르면 페이지를 새로 열기 전까지 기억한다.
   *
   * @param {boolean} acceptAll 이름으로 거르지 않고 주변 기기를 전부 보여준다
   *                            (프린터 이름이 예상과 달라 목록이 비었을 때)
   */
  async chooseDevice({ acceptAll = false } = {}) {
    // 쓰는 서비스(FF00)로는 거르지 않는다: 광고에 싣지 않는 프린터라 목록이 비게 된다.
    // 조건은 "이 중 하나라도 맞으면" 이다 → 이름 접두어, 또는 (알려진 경우) 광고에 싣는 서비스 번호
    const filters = [
      ...this.#namePrefixes.map(namePrefix => ({ namePrefix })),
      ...this.#advertisedServices.map(service => ({ services: [service] })),
    ];
    const device = await navigator.bluetooth.requestDevice(
      acceptAll
        ? { acceptAllDevices: true, optionalServices: [SERVICE_UUID] }
        : { filters, optionalServices: [SERVICE_UUID] },
    );
    if (this.#device && this.#device !== device) this.disconnect();
    this.#device = device;
    device.addEventListener('gattserverdisconnected', () => { this.#session = null; });
    return device;
  }

  /** 고른 프린터를 잊는다 → 다음 인쇄 때 다시 고른다 */
  forget() {
    this.disconnect();
    this.#device = null;
  }

  async #open() {
    if (this.connected) return this.#session;
    const device = this.#device;
    if (!device?.gatt) throw new Error('프린터를 먼저 선택해 주세요');

    const server  = await withTimeout(device.gatt.connect(), 15_000, '프린터 연결 시간이 초과됐습니다. 전원을 확인해 주세요');
    const service = await server.getPrimaryService(SERVICE_UUID);
    const write   = await service.getCharacteristic(CHAR_WRITE_UUID);

    const statusHandlers = [];
    const creditHandlers = [];
    // 두 알림 채널을 인쇄 전에 모두 켜야 한다 — 하나만 켜면 작업이 멈춘다.
    // 그래도 채널이 없는 기기를 연결 단계에서 내치지는 않는다 (간격만으로도 인쇄는 된다).
    for (const [uuid, handlers] of [[CHAR_STATUS_UUID, statusHandlers], [CHAR_CREDITS_UUID, creditHandlers]]) {
      try {
        const ch = await service.getCharacteristic(uuid);
        ch.addEventListener('characteristicvaluechanged', (e) => {
          if (!e.target.value) return;
          const bytes = toBytes(e.target.value);
          for (const fn of handlers) fn(bytes);
        });
        await ch.startNotifications();
      } catch (e) {
        console.warn('프린터 알림 채널을 열지 못했습니다', uuid, e);
      }
    }

    // 응답 없는 쓰기가 훨씬 빠르다. 브라우저(Bluefy 등)나 펌웨어가 안 주면 일반 쓰기로.
    const fast = Boolean(write.properties?.writeWithoutResponse) && typeof write.writeValueWithoutResponse === 'function';
    const port = {
      write: async (bytes) => {
        const payload = new Uint8Array(bytes); // subarray 를 그대로 넘기면 거부하는 구현이 있다
        if (fast) await write.writeValueWithoutResponse(payload);
        else if (typeof write.writeValueWithResponse === 'function') await write.writeValueWithResponse(payload);
        else await write.writeValue(payload);
      },
      onStatus:  (fn) => statusHandlers.push(fn),
      onCredits: (fn) => creditHandlers.push(fn),
    };

    const session = this.#createSession(port);
    await session.handshake();
    this.#session = session;
    return session;
  }

  /** 배터리 % (모르면 null). 인쇄 중에는 부르지 않는다 */
  async battery() {
    if (this.#busy) return null;
    try { return await (await this.#open()).battery?.() ?? null; }
    catch { return null; }
  }

  /**
   * 인쇄. 연결이 끊겨 있으면 다시 붙는다 (같은 페이지에서는 선택 창 없이).
   * @returns {{ acknowledged: boolean }}
   */
  async print(bitmap, options = {}) {
    if (this.#busy) throw new Error('이미 인쇄 중입니다');
    this.#busy = true;
    clearTimeout(this.#idleTimer);
    try {
      const session = await this.#open();
      return await session.print(bitmap, options);
    } finally {
      this.#busy = false;
      this.#idleTimer = setTimeout(() => this.disconnect(), IDLE_DISCONNECT_MS);
    }
  }

  /**
   * 다른 프린터 항목을 쓰기 전에 연결을 놓아준다 (고른 기기는 기억한다).
   * 같은 기기를 두 항목(PeriPage 203 · 304dpi)에서 고를 수 있어서, 안 놓으면 선택 창에 안 뜨거나
   * 이쪽의 자동 끊기가 저쪽의 인쇄 도중에 연결을 끊는다.
   * 이쪽이 연 연결이 없으면 건드리지 않는다 — 지금 이어진 연결은 다른 항목의 것이다.
   */
  release() {
    if (this.#busy) return;
    clearTimeout(this.#idleTimer);
    if (this.#session) this.disconnect();
  }

  disconnect() {
    clearTimeout(this.#idleTimer);
    this.#session = null;
    try { this.#device?.gatt?.disconnect(); } catch { /* 이미 끊김 */ }
  }
}

/** 앱 전체에서 프린터 연결은 하나 — 인쇄 창을 닫았다 열어도 다시 고르지 않게 */
export const printer = new BleLabelPrinter({
  namePrefixes: NAME_PREFIXES,
  createSession: (port) => new P50Session(port),
});
