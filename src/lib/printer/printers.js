/**
 * 지원하는 프린터 목록. 인쇄 창은 여기 적힌 것만 보고 움직인다.
 *
 * 드라이버가 갖춰야 하는 것:
 *   deviceName                      고른 프린터 이름 (없으면 null)
 *   chooseDevice({ acceptAll })     브라우저의 선택 창 — 버튼을 누른 직후에 부른다
 *   forget()                        고른 프린터를 잊는다
 *   print(bitmap, opts)             → { acknowledged }
 *   restore()                       (선택) 전에 허용한 프린터를 선택 창 없이 다시 잡는다
 */
import { printer as p50, bluetoothSupport } from './p50Ble.js';
import { bixolon, serialSupport } from './escposSerial.js';
import { HEAD_WIDTH_DOTS } from './bitmap.js';
import { peripage } from './peripageBle.js';
import { PRINT_ROWS_PER_SECOND, DEFAULT_DENSITY, MIN_DENSITY, MAX_DENSITY } from './p50Protocol.js';
import * as PP from './peripageProtocol.js';

export const PRINTERS = [
  {
    id: 'p50',
    label: 'Marklife P50',
    link: 'ble',                       // 블루투스 LE (Web Bluetooth)
    driver: p50,
    support: bluetoothSupport,
    headDots: HEAD_WIDTH_DOTS,
    rowsPerSecond: PRINT_ROWS_PER_SECOND,
    density: { min: MIN_DENSITY, max: MAX_DENSITY },
    defaults: { density: DEFAULT_DENSITY, feedMm: 12, widthMm: 48, align: 'center' },
    doneText: '라벨을 인쇄했습니다',
  },
  {
    id: 'peripage',
    label: 'PeriPage A6',
    link: 'ble',                       // P50 과 같은 계열 — 블루투스 LE (Web Bluetooth)
    driver: peripage,
    support: bluetoothSupport,
    headDots: 384,                     // 203dpi · 인쇄 폭 48mm (A6+ 304dpi 는 지원하지 않는다)
    rowsPerSecond: null,               // 실측한 속도 값이 없다 → 시간 표시 생략
    density: { min: PP.MIN_DENSITY, max: PP.MAX_DENSITY, labels: PP.DENSITY_LABELS },
    defaults: { density: PP.DEFAULT_DENSITY, feedMm: 12, widthMm: 48, align: 'center' },
    doneText: '라벨을 프린터로 보냈습니다',   // 프린터의 응답은 "다 받았다"까지만 알려준다
  },
  {
    id: 'bixolon',
    label: 'Bixolon SPP-R200',
    link: 'serial',                    // 블루투스 클래식 (Web Serial)
    driver: bixolon,
    support: serialSupport,
    headDots: 384,                     // 2인치 · 203dpi · 인쇄 폭 48mm
    rowsPerSecond: null,               // 완료 신호도, 믿을 만한 속도 값도 없다 → 시간 표시 생략
    density: null,
    defaults: { feedMm: 12, widthMm: 48, align: 'center' },
    doneText: '라벨을 프린터로 보냈습니다',
  },
];

export const printerById = (id) => PRINTERS.find(p => p.id === id) ?? PRINTERS[0];
