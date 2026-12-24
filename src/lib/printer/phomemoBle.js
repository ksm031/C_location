/**
 * Web Bluetooth 로 Phomemo M220 에 연결한다.
 *
 * BLE 구조가 P50 과 같아서 (FF00 서비스 · FF02 쓰기 · FF03 알림) 연결 코드는 그대로 쓰고
 * (p50Ble.js 의 BleLabelPrinter), 광고 이름과 인쇄 절차만 다르다.
 *
 * 되는 곳: 안드로이드 크롬, PC 크롬/엣지, 아이폰은 Bluefy 브라우저.
 * 제조사 앱(Print Master 등)이 연결 중이면 목록에 안 뜰 수 있다 → 앱을 완전히 닫는다.
 */
import { BleLabelPrinter } from './p50Ble.js';
import { PhomemoSession } from './phomemoSession.js';
import { NAME_PREFIXES, ADVERTISED_SERVICE } from './phomemoProtocol.js';

export const phomemoM220 = new BleLabelPrinter({
  namePrefixes: NAME_PREFIXES,
  advertisedServices: [ADVERTISED_SERVICE],
  createSession: (port) => new PhomemoSession(port),
});
