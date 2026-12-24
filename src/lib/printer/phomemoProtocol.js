/**
 * Phomemo M220 통신 규격 (바이트 만들기만 — 블루투스 없음).
 *
 * 제조사 공식 문서는 없다. 아래 값은 공개된 분석 자료에 적힌 "사실"(바이트 값 · 관측 기록)만 가져왔고
 * 코드는 새로 썼다 (자료마다 라이선스가 다르다 — THIRD_PARTY.md 참고).
 *
 * 명령 방식이 자료마다 달라서 둘 다 넣고 고를 수 있게 했다:
 *
 *   'label'  (기본) M110 계열 라벨 프린터 방식 — 속도 · 진하기 · 용지 종류 → 그림 → 맺음.
 *            vivier/phomemo-tools 가 M110 · M120 · M220 · M221 을 같은 드라이버로 다룬다 (USB 통신 기록 기준).
 *            용지 종류(틈 있는 라벨 / 연속 용지)를 작업마다 알려줄 수 있다.
 *   'plain'  일반 ESC/POS 방식 — 초기화 · 열 설정 → 그림 → 이송.
 *            espoolbuddy 가 실제 M220 에 BLE 로 찍었다고 적은 순서 (2026-11). 용지 종류는 알려주지 않는다.
 *
 * 검증 상태: 이 앱에서는 실기기로 아직 확인하지 못했다. 동작이 다르면 고칠 곳은 이 파일이다.
 */
import { cmdInit, cmdRasterBand, cmdFeedDots } from './escpos.js';
import { concatBytes } from './p50Protocol.js';
import { appendBlankRows } from './bitmap.js';

/** 광고 이름 접두어 (phomymo 의 기기 정의). 이름이 다르면 아래 서비스 번호로 걸린다 */
export const NAME_PREFIXES = ['M220'];

/** 광고에 싣는 서비스 번호 (espoolbuddy 가 실제 M220 을 이것으로 찾는다). 선택 창에서 이름과 함께 거르는 데만 쓴다 */
export const ADVERTISED_SERVICE = 0xaf30;

/** 헤드 폭 576 dots = 72mm (203dpi) */
export const HEAD_DOTS = 576;

/**
 * 그림 명령(GS v 0) 하나에 담는 행 수의 상한 = 150mm.
 * phomemo-tools 이슈 13 의 기록: M220 은 한 명령에 1200행까지만 받고, 그림 명령 하나하나를 따로 된 작업처럼
 * 다뤄 사이마다 6mm 쯤 틈이 생긴다 → 스티커 한 장은 항상 명령 하나로 보낸다 (240행).
 * 이보다 긴 연속 용지 라벨만 나뉘고, 그때는 이음매가 보일 수 있다.
 */
export const MAX_RASTER_ROWS = 1200;

/**
 * 한 번에 쓰는 바이트 수와 쓰기 사이에 쉬는 시간.
 * 이 프린터는 흐름 제어가 없다: 쉬지 않고 밀어 넣으면 그림 중간에 연결이 끊긴다는 기록이 있다
 * (espoolbuddy · phomymo 모두 128바이트 · 20ms).
 */
export const CHUNK_SIZE = 128;
export const CHUNK_GAP_MS = 20;

/** 진하기 1(연하게)~15(진하게), 기본 10 — 'label' 방식에서만 쓰인다 */
export const MIN_DENSITY = 1;
export const MAX_DENSITY = 15;
export const DEFAULT_DENSITY = 10;

export const DIALECTS = ['label', 'plain'];
export const DEFAULT_DIALECT = 'label';

/** 용지 종류 (1F 11 n) */
export const MEDIA = { gap: 0x0a, continuous: 0x0b, blackMark: 0x26 };

/** 'plain' 방식에서 스티커 한 장 뒤에 내보내는 길이 — espoolbuddy 가 보내는 값 (ESC J 0x20 = 4mm) */
export const PLAIN_LABEL_FEED_DOTS = 0x20;

/** 1B 4E 0D n — 인쇄 속도 1(느림)~5(빠름) */
export const cmdSpeed = (speed = 5) => Uint8Array.of(0x1b, 0x4e, 0x0d, Math.max(1, Math.min(5, Math.round(Number(speed)) || 5)));

/** 1B 4E 04 n — 진하기 */
export function cmdDensity(level = DEFAULT_DENSITY) {
  const n = Math.round(Number(level));
  return Uint8Array.of(0x1b, 0x4e, 0x04, Number.isFinite(n) ? Math.max(MIN_DENSITY, Math.min(MAX_DENSITY, n)) : DEFAULT_DENSITY);
}

/** 1F 11 n — 용지 종류 */
export const cmdMedia = (paper) => Uint8Array.of(0x1f, 0x11, paper === 'gap' ? MEDIA.gap : MEDIA.continuous);

/** 1F F0 05 00 · 1F F0 03 00 — 작업 맺음. 틈 있는 라벨이면 프린터가 여기서 다음 틈까지 내보낸다 */
export const cmdFooter = () => Uint8Array.of(0x1f, 0xf0, 0x05, 0x00, 0x1f, 0xf0, 0x03, 0x00);

/** 1B 37 07 64 64 — 열 설정. 'plain' 방식에서 제조사 앱이 보낸다는 값 그대로 */
export const cmdHeat = () => Uint8Array.of(0x1b, 0x37, 0x07, 0x64, 0x64);

/** 알림 `1A 0F 0C` = 한 장을 다 찍었다 · `1A 0B B8` = 프린터가 작업을 취소(거부)했다. 그 밖은 null */
export function readPrintReply(bytes) {
  if (!bytes) return null;
  for (let i = 0; i + 2 < bytes.length; i++) {
    if (bytes[i] !== 0x1a) continue;
    if (bytes[i + 1] === 0x0f && bytes[i + 2] === 0x0c) return 'done';
    if (bytes[i + 1] === 0x0b && bytes[i + 2] === 0xb8) return 'cancelled';
  }
  return null;
}

/**
 * 완료 알림을 기다리는 가장 긴 시간. 알림이 안 오는 환경에서는 이만큼 쉬고 다음 장으로 넘어간다
 * (찍는 중에 다음 작업을 받으면 그림 데이터를 명령으로 잘못 읽어 빈 용지만 내보낸다는 기록이 있다).
 * 초당 150행은 phomymo 가 M110 에 쓰는 어림값이다 — M220 의 실제 속도는 모른다.
 */
export const printWaitMs = (rows) => Math.max(2500, Math.ceil(rows / 150 * 1000) + 1500);

/**
 * 라벨 한 장 → 보낼 바이트.
 *
 * @param {'gap'|'continuous'} paper  틈 있는 스티커인지 연속 용지인지
 * @param {number} feedAfterDots      연속 용지에서 그림 뒤에 더 내보낼 길이
 * @returns {{ head: Uint8Array, rasters: Uint8Array[], tail: Uint8Array, rows: number }}
 *   head · rasters · tail 을 차례로 이으면 한 장. rasters 하나하나가 완결된 그림 명령이다
 */
export function buildJob(bitmap, { dialect = DEFAULT_DIALECT, density = DEFAULT_DENSITY, paper = 'continuous', feedAfterDots = 0 } = {}) {
  const plain = dialect === 'plain';
  // 'label' 방식에서 이송 명령(ESC J)이 듣는지 모른다 → 뒤 여백은 흰 행을 그림에 붙여 확실하게 내보낸다
  const image = !plain && paper !== 'gap' ? appendBlankRows(bitmap, feedAfterDots) : bitmap;
  const rasters = [];
  for (let y = 0; y < image.heightDots; y += MAX_RASTER_ROWS) {
    rasters.push(cmdRasterBand(image, y, Math.min(MAX_RASTER_ROWS, image.heightDots - y)));
  }
  if (plain) {
    return {
      head: concatBytes([cmdInit(), cmdHeat()]),
      rasters,
      tail: cmdFeedDots(paper === 'gap' ? PLAIN_LABEL_FEED_DOTS : feedAfterDots),
      rows: image.heightDots,
    };
  }
  return {
    head: concatBytes([cmdSpeed(), cmdDensity(density), cmdMedia(paper)]),
    rasters,
    tail: cmdFooter(),
    rows: image.heightDots,
  };
}
