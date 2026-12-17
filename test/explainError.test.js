import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explainError } from '../src/lib/printer/explainError.js';

test('오류 안내: 브라우저가 낸 오류는 원래 이름과 내용을 끝에 붙인다', () => {
  const e = new DOMException('Failed to open serial port.', 'NetworkError');
  const text = explainError(e, 'serial');
  assert.match(text, /^프린터와 연결하지 못했거나 연결이 끊겼습니다/);
  assert.match(text, /\n\(오류 내용: NetworkError — Failed to open serial port\.\)$/);
  // 블루투스(BLE) 프린터도 같다
  assert.match(explainError(new DOMException('GATT Server is disconnected.', 'NetworkError'), 'ble'), /\(오류 내용: NetworkError — GATT Server is disconnected\.\)$/);
});

test('오류 안내: 풀어 쓴 말이 없는 오류는 내용을 한 번만 보여준다', () => {
  const text = explainError(new DOMException('The port is already open.', 'InvalidStateError'), 'serial');
  assert.equal(text, 'The port is already open.\n(오류 내용: InvalidStateError)');
});

test('오류 안내: 우리가 만든 오류와 취소에는 덧붙이지 않는다', () => {
  assert.equal(explainError(new Error('프린터를 먼저 선택해 주세요'), 'serial'), '프린터를 먼저 선택해 주세요');
  assert.equal(explainError(new DOMException('취소', 'AbortError'), 'serial'), '인쇄를 취소했습니다');
  assert.equal(explainError(undefined, 'serial'), '알 수 없는 오류');
});
