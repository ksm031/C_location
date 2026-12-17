/**
 * 지원하는 프린터 목록. 인쇄 창은 여기 적힌 것만 보고 움직인다.
 * link = 연결 방법: 'ble' 블루투스 LE (Web Bluetooth) · 'serial' 블루투스 클래식 (Web Serial, PC 전용)
 *
 * 드라이버가 갖춰야 하는 것:
 *   deviceName                      고른 프린터 이름 (없으면 null)
 *   chooseDevice({ acceptAll })     브라우저의 선택 창 — 버튼을 누른 직후에 부른다
 *   forget()                        고른 프린터를 잊는다
 *   print(bitmap, opts)             → { acknowledged }
 *   restore()                       (선택) 전에 허용한 프린터를 선택 창 없이 다시 잡는다
 *
 * labelFeed = 스티커(갭 라벨) 용지에서 다음 장의 자리를 맞추는 방법 (lib/label/labelPaper.js)
 *   'sensor'  프린터가 틈을 감지한다 — print() 에 paper: 'gap' 을 넘긴다
 *   'pitch'   틈 감지 명령을 확인하지 못했다 — 라벨 높이 + 틈만큼 정해진 길이로 내보낸다
 *
 * labelSeekOption = 설정에 "틈 감지 사용 (실험)" 을 보여준다. 켜면(설정의 labelSeek) labelFeed 대신
 *   'seek' 으로 찍는다: print() 에 paper: 'gap' 을 넘기고, 위 여백은 그대로 남긴다
 */
import { printer as p50, bluetoothSupport } from './p50Ble.js';
import { bixolon, serialSupport } from './escposSerial.js';
import { HEAD_WIDTH_DOTS } from './bitmap.js';
import { peripage } from './peripageBle.js';
import { PRINT_ROWS_PER_SECOND, DEFAULT_DENSITY, MIN_DENSITY, MAX_DENSITY } from './p50Protocol.js';
import * as PP from './peripageProtocol.js';
import { LABEL_PAPER_DEFAULTS } from '../label/labelPaper.js';

export const PRINTERS = [
  {
    id: 'p50',
    label: 'Marklife P50',
    link: 'ble',
    driver: p50,
    support: bluetoothSupport,
    headDots: HEAD_WIDTH_DOTS,
    rowsPerSecond: PRINT_ROWS_PER_SECOND,
    density: { min: MIN_DENSITY, max: MAX_DENSITY },
    labelFeed: 'sensor',               // 갭 용지 모드: 인쇄 뒤 다음 틈을 찾아 멈춘다 (LabelForge 문서, P50S 실기기)
    defaults: { density: DEFAULT_DENSITY, feedMm: 12, widthMm: 48, align: 'center', ...LABEL_PAPER_DEFAULTS },
    doneText: '라벨을 인쇄했습니다',
  },
  {
    id: 'peripage',
    label: 'PeriPage A6',
    link: 'ble',
    driver: peripage,
    support: bluetoothSupport,
    headDots: 384,                     // 203dpi · 인쇄 폭 48mm (A6+ 304dpi 는 지원하지 않는다)
    rowsPerSecond: null,               // 실측한 속도 값이 없다 → 시간 표시 생략
    density: { min: PP.MIN_DENSITY, max: PP.MAX_DENSITY, labels: PP.DENSITY_LABELS },
    labelFeed: 'pitch',                // P50 과 같은 계열. 펌웨어에 경계 찾기 명령이 있어 보이지만 실기기로 확인된 적이 없다
    defaults: { density: PP.DEFAULT_DENSITY, feedMm: 12, widthMm: 48, align: 'center', ...LABEL_PAPER_DEFAULTS },
    doneText: '라벨을 프린터로 보냈습니다',   // 프린터의 응답은 "다 받았다"까지만 알려준다
  },
  {
    id: 'bixolon',
    label: 'Bixolon SPP-R200 (PC 전용)',
    link: 'serial',                    // 블루투스 클래식 — PC 크롬·엣지의 Web Serial. 휴대폰에서는 막는다
    driver: bixolon,
    support: serialSupport,
    headDots: 384,                     // 2인치 · 203dpi · 인쇄 폭 48mm
    rowsPerSecond: null,               // 완료 신호도, 믿을 만한 속도 값도 없다 → 시간 표시 생략
    density: null,
    labelFeed: 'pitch',                // 라벨 모드의 이송 명령을 공식 문서에서 확인하지 못했다
    labelSeekOption: true,             // 본체에 틈 감지(라벨 모드)가 있다. 다음 틈으로 보내는 명령은 FF 로 추정 — 실기기 확인 전
    defaults: { feedMm: 12, widthMm: 48, align: 'center', labelSeek: false, ...LABEL_PAPER_DEFAULTS },
    doneText: '라벨을 프린터로 보냈습니다',
  },
];

export const printerById = (id) => PRINTERS.find(p => p.id === id) ?? PRINTERS[0];

/** 스티커 용지에서 실제로 쓸 방법 — 프린터의 기본 방법에 사용자의 "틈 감지 사용 (실험)" 설정을 반영한다 */
export const labelFeedFor = (printer, cfg) => (printer.labelSeekOption && cfg?.labelSeek ? 'seek' : printer.labelFeed);
