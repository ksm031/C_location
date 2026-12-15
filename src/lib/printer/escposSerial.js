/**
 * Web Serial 로 Bixolon SPP-R200 시리즈에 연결한다.
 *
 * 이 프린터의 블루투스는 클래식(SPP)이라 Web Bluetooth(BLE 전용)로는 닿지 않는다.
 * 대신 크롬의 Web Serial 이 페어링된 블루투스 시리얼 포트를 열어 준다.
 *
 *   되는 곳: 안드로이드 크롬 138 이상, PC 크롬/엣지.
 *   안 되는 곳: 아이폰 (사파리·크롬·Bluefy 모두 블루투스 클래식에 닿을 방법이 없다).
 *
 * P50 과 다른 점:
 *   - 먼저 휴대폰의 블루투스 설정에서 프린터를 페어링(등록)해 둬야 목록에 뜬다.
 *   - 안드로이드에서는 크롬 앱에 "근처 기기" 권한이 있어야 페어링된 기기를 읽는다.
 *     권한 없이 한 번 목록을 읽은 크롬은 빈 목록을 계속 들고 있어서, 권한을 준 뒤
 *     크롬을 완전히 껐다 켜야 할 수 있다 (크롬 소스로 확인, 실기기로는 미확인).
 *   - 브라우저가 기기 이름을 알려주지 않는다.
 *   - 한 번 허용한 포트는 페이지를 새로 열어도 기억된다 (restore).
 */
import { sendEscPosJob } from './escpos.js';

/** 블루투스 표준 Serial Port 서비스 */
export const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';

/** 'ok' | 'unsupported'(브라우저에 기능 없음) | 'insecure'(HTTPS 아님) */
export function serialSupport() {
  if (typeof navigator === 'undefined' || !navigator.serial) return 'unsupported';
  if (typeof window !== 'undefined' && !window.isSecureContext) return 'insecure';
  return 'ok';
}

/** 페어링된 블루투스 시리얼 프린터만 보여 달라는 요청 */
export function serialPortRequest() {
  return {
    filters: [{ bluetoothServiceClassId: SPP_UUID }],
    allowedBluetoothServiceClassIds: [SPP_UUID],
  };
}

/** 인쇄 후 이만큼 조용하면 포트를 닫는다. 바로 닫으면 아직 안 나간 데이터가 잘릴 수 있다. */
const IDLE_DISCONNECT_MS = 30_000;

const withTimeout = (promise, ms, message) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
]);

class EscPosSerial {
  #port = null;
  #idleTimer = null;
  #busy = false;

  /** 고른 포트가 있으면 표시용 이름 (브라우저가 실제 기기 이름은 주지 않는다) */
  get deviceName() { return this.#port ? 'Bixolon (블루투스 시리얼)' : null; }

  /**
   * 전에 허용해 둔 포트를 다시 잡는다 (선택 창 없이). 하나로 정해질 때만 잡는다.
   * @returns {Promise<boolean>} 잡았으면 true
   */
  async restore() {
    if (this.#port) return true;
    try {
      const ports = await navigator.serial.getPorts();
      const bluetooth = ports.filter(p => p.getInfo?.().bluetoothServiceClassId);
      const pick = bluetooth.length === 1 ? bluetooth[0] : ports.length === 1 ? ports[0] : null;
      if (pick && !this.#port) this.#port = pick;
    } catch { /* 기억된 포트가 없으면 인쇄할 때 고르면 된다 */ }
    return Boolean(this.#port);
  }

  /**
   * 프린터 고르기 (브라우저의 포트 선택 창). 버튼을 누른 직후에 불러야 한다.
   *
   * allowedBluetoothServiceClassIds 를 같이 적는 이유: 크롬은 이 값이 있고 필터가 전부
   * 블루투스일 때만 "블루투스 전용 요청"으로 보고, 블루투스가 꺼져 있거나 크롬에
   * 근처 기기 권한이 없을 때 그 안내를 선택 창에 띄운다. 빼면 안내 없이 빈 목록만 나온다.
   * (chromium: SerialChooserController::IsWirelessSerialPortOnly)
   *
   * @param {boolean} acceptAll 블루투스 시리얼만 거르지 않고 USB 포트도 같이 보여준다
   */
  async chooseDevice({ acceptAll = false } = {}) {
    const port = await navigator.serial.requestPort(
      acceptAll ? {} : serialPortRequest(),
    );
    if (this.#port && this.#port !== port) await this.disconnect();
    this.#port = port;
    return port;
  }

  /** 고른 포트를 잊는다 → 다음 인쇄 때 다시 고른다 */
  forget() {
    this.disconnect();
    this.#port = null;
  }

  async #open() {
    const port = this.#port;
    if (!port) throw new Error('프린터를 먼저 선택해 주세요');
    if (!port.writable) {
      // baudRate 는 꼭 적어야 하는 값이지만 블루투스에서는 쓰이지 않는다
      await withTimeout(
        port.open({ baudRate: 115200 }),
        15_000,
        '프린터 연결 시간이 초과됐습니다. 전원이 켜져 있는지, 다른 휴대폰이 연결 중이 아닌지 확인해 주세요',
      );
    }
    return port;
  }

  /**
   * 인쇄. 포트가 닫혀 있으면 다시 연다.
   * @returns {{ acknowledged: boolean }}  다 보내면 true (프린터가 완료 신호를 주지 않는다)
   */
  async print(bitmap, options = {}) {
    if (this.#busy) throw new Error('이미 인쇄 중입니다');
    this.#busy = true;
    clearTimeout(this.#idleTimer);
    let failed = false;
    try {
      const port = await this.#open();
      const writer = port.writable.getWriter();
      try {
        return await sendEscPosJob(
          async (bytes) => { await writer.ready; await writer.write(bytes); },
          bitmap,
          options,
        );
      } finally {
        writer.releaseLock();
      }
    } catch (e) {
      failed = e?.name !== 'AbortError';
      throw e;
    } finally {
      this.#busy = false;
      // 오류가 났으면 바로 닫아서 다음 인쇄가 새로 연결하게 한다
      if (failed) await this.disconnect();
      else this.#idleTimer = setTimeout(() => this.disconnect(), IDLE_DISCONNECT_MS);
    }
  }

  async disconnect() {
    clearTimeout(this.#idleTimer);
    const port = this.#port;
    try { if (port?.writable || port?.readable) await port.close(); } catch { /* 이미 닫힘 */ }
  }
}

/** 앱 전체에서 연결은 하나 — 인쇄 창을 닫았다 열어도 다시 고르지 않게 */
export const bixolon = new EscPosSerial();
