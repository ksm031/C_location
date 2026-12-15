/**
 * Web Bluetooth 로 PeriPage A6 에 연결한다.
 *
 * P50 과 같은 계열이라 연결 코드는 그대로 쓰고 (p50Ble.js 의 BleLabelPrinter),
 * 광고 이름과 인쇄 절차만 다르다.
 *
 * 되는 곳: 안드로이드 크롬, PC 크롬/엣지, 아이폰은 Bluefy 브라우저.
 * 프린터를 휴대폰 블루투스 설정에 등록(페어링)할 필요는 없다.
 * 제조사 앱이 연결 중이면 목록에 안 뜰 수 있다 → 앱을 완전히 닫는다.
 */
import { BleLabelPrinter } from './p50Ble.js';
import { PeriPageSession } from './peripageSession.js';
import { NAME_PREFIXES } from './peripageProtocol.js';

export const peripage = new BleLabelPrinter({
  namePrefixes: NAME_PREFIXES,
  createSession: (port) => new PeriPageSession(port),
});
