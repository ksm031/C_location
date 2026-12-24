import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BleLabelPrinter } from '../src/lib/printer/p50Ble.js';

/** 브라우저는 같은 기기를 다시 고르면 같은 객체를 준다 → 두 드라이버가 한 기기를 나눠 갖는다 */
function fakeDevice() {
  const device = new EventTarget();
  device.name = 'PeriPage_TEST';
  device.drops = 0;
  device.gatt = {
    connected: false,
    async connect() { this.connected = true; return this; },
    disconnect() {
      if (!this.connected) return;
      this.connected = false;
      device.drops++;
      device.dispatchEvent(new Event('gattserverdisconnected'));
    },
    async getPrimaryService() {
      return { getCharacteristic: async () => Object.assign(new EventTarget(), { properties: {}, startNotifications: async () => {}, writeValue: async () => {} }) };
    },
  };
  return device;
}

const make = (print = async () => ({ acknowledged: true })) => new BleLabelPrinter({
  namePrefixes: ['PeriPage'], createSession: () => ({ handshake: async () => {}, print }),
});

test('같은 기기를 두 항목에서 쓸 때: 놓아주면 연결만 끊고 기기는 기억하며, 저쪽 연결은 건드리지 않는다', async () => {
  const device = fakeDevice();
  Object.defineProperty(globalThis, 'navigator', { value: { bluetooth: { requestDevice: async () => device } }, configurable: true });
  const a = make();
  const b = make();
  a.release();   // 고른 적이 없으면 아무 일도 없다

  await a.chooseDevice();
  await a.print({});
  assert.equal(a.connected, true);
  a.release();
  assert.equal(device.gatt.connected, false, '다시 선택 창에 뜰 수 있게 끊는다');
  assert.equal(a.deviceName, 'PeriPage_TEST');

  await b.chooseDevice();
  await b.print({});
  a.release();
  assert.equal(b.connected, true, 'b 가 연 연결을 a 가 끊지 않는다');
  assert.equal(device.drops, 1);

  // 돌아와도 선택 창 없이 다시 붙는다
  b.release();
  assert.deepEqual(await a.print({}), { acknowledged: true });
  a.disconnect();
});

test('인쇄 중에는 놓아주지 않는다', async () => {
  const device = fakeDevice();
  Object.defineProperty(globalThis, 'navigator', { value: { bluetooth: { requestDevice: async () => device } }, configurable: true });
  let finish;
  const a = make(() => new Promise(resolve => { finish = resolve; }));
  await a.chooseDevice();
  const printing = a.print({});
  while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
  a.release();
  assert.equal(device.gatt.connected, true);
  finish({ acknowledged: true });
  await printing;
  a.disconnect();
});
