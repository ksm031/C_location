/**
 * MarkLife P50 / P50S 통신 규격 (바이트 만들기만 — 블루투스 없음).
 *
 * 제조사 공식 문서는 없다. 아래 바이트는 전부 오픈소스 LabelForge 가
 * 제조사 안드로이드 앱의 블루투스 통신을 캡처해 정리한 문서를 근거로 한다.
 *   https://github.com/Finnfj/labelforge  (MIT) — docs/PROTOCOL.md
 *
 * 검증 상태: 그 문서는 P50S(펌웨어 V2.0.00) 실기기 기준이다.
 * 일반 P50 과 57mm 연속 용지는 이 앱에서 아직 실물로 확인하지 못했다.
 * 동작이 다르면 고칠 곳은 이 파일이다.
 */
import { deflate } from 'pako';

// ── GATT (BLE) ──
export const SERVICE_UUID      = '0000ff00-0000-1000-8000-00805f9b34fb';
export const CHAR_STATUS_UUID  = '0000ff01-0000-1000-8000-00805f9b34fb'; // notify: 응답
export const CHAR_WRITE_UUID   = '0000ff02-0000-1000-8000-00805f9b34fb'; // write
export const CHAR_CREDITS_UUID = '0000ff03-0000-1000-8000-00805f9b34fb'; // notify: 흐름 제어

/**
 * 광고 이름 접두어. 이 프린터는 서비스 UUID 를 광고하지 않아 이름으로만 걸러진다.
 * 관측된 이름: P50S-F871-BLE, P50_2950_BLE
 */
export const NAME_PREFIXES = ['P50', 'Marklife', 'Printer'];

/**
 * 한 번에 쓰는 바이트 수. 제조사 앱은 217(MTU 220-3)을 쓰지만
 * Web Bluetooth 는 MTU 를 알려주지 않으므로 실기기에서 검증된 90 을 쓴다.
 */
export const CHUNK_SIZE = 90;

/** 청크 사이 간격: 크레딧이 오는 중 / 한 번도 안 온 경우 */
export const DELAY_WITH_CREDITS_MS    = 5;
export const DELAY_WITHOUT_CREDITS_MS = 30;

export const PAPER = { continuous: 0x10, gap: 0x20, blackMark: 0x30 };

export const MIN_DENSITY = 1;
export const MAX_DENSITY = 15;
/** 제조사 앱 캡처에 찍힌 값 (1F 70 02 0A …) */
export const DEFAULT_DENSITY = 10;

/** 프린터가 행을 소화하는 속도 (실측, 행/초) — 완료 응답 대기 시간 계산용 */
export const PRINT_ROWS_PER_SECOND = 43;

const cmd = (...bytes) => Uint8Array.from(bytes);

// ── 명령 ──
export const setBluetoothType = () => cmd(0x1f, 0xb2, 0x00);          // 연결 직후 1회
export const startPrintJob    = () => cmd(0x1f, 0xc0, 0x01, 0x00);
export const stopPrintJob     = () => cmd(0x1f, 0xc0, 0x01, 0x01);
export const alignPaperStart  = () => cmd(0x1f, 0x11, 0x51);          // 인쇄 전 되감기
export const alignPaperEnd    = () => cmd(0x1f, 0x11, 0x50);          // 인쇄 후 절취 위치로
export const setPaperType     = (type) => cmd(0x1f, 0x80, 0x02, type); // 02 = 응답 없음
export const locate           = (type) => cmd(0x1f, 0x12, type, 0x00); // 다음 라벨 경계 찾기
export const getFirmware      = () => cmd(0x10, 0xff, 0x20, 0xf1);
export const getBattery       = () => cmd(0x10, 0xff, 0x50, 0xf1);

export function setPrintParams(density = DEFAULT_DENSITY) {
  const d = Math.max(MIN_DENSITY, Math.min(MAX_DENSITY, Math.round(density)));
  return cmd(0x1f, 0x70, 0x02, d, 0, 0, 0, 0, 0, 0); // 뒤 6바이트는 의미 미상, 캡처대로 0
}

export function concatBytes(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/**
 * 래스터 이미지 명령
 *   1F 10 <행바이트 BE16> <높이 BE16> <압축길이 BE32> <zlib>
 *
 * - 3·4번째 바이트는 dot 폭이 아니라 "행당 바이트 수".
 * - zlib 은 windowBits 10 이어야 한다 (프린터 쪽 창이 1KB). 그래서 브라우저 내장
 *   CompressionStream 을 못 쓰고 pako 를 쓴다. 이 옵션이 바뀌면 테스트의 골든이 깨진다.
 */
export function encodeRaster(bitmap) {
  const payload = deflate(bitmap.data, { level: -1, windowBits: 10, memLevel: 8, strategy: 0 });
  const n = payload.length;
  const head = cmd(
    0x1f, 0x10,
    (bitmap.rowBytes >> 8) & 0xff, bitmap.rowBytes & 0xff,
    (bitmap.heightDots >> 8) & 0xff, bitmap.heightDots & 0xff,
    (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff,
  );
  return concatBytes([head, payload]);
}

/**
 * 라벨 한 장 = 작업 하나.
 *
 * stream   설정 → 시작 → 되감기 → 래스터 → 경계찾기 → 종료 를 이어 붙인 한 덩어리.
 *          프린터는 바이트 흐름으로 읽으므로 청크 경계는 아무 데나 떨어져도 된다.
 *          전부 흐름 제어(크레딧) 아래에서 보낸다.
 * epilogue 작업 뒤에 따로 보내는 절취 위치 이송.
 *
 * 연속 용지는 찾을 틈이 없으므로 locate 도 '없음'(0x10) 모드로 나간다.
 */
export function buildJob(bitmap, { paper = 'continuous', density = DEFAULT_DENSITY } = {}) {
  const type = PAPER[paper] ?? PAPER.continuous;
  return {
    stream: concatBytes([
      setPaperType(type),
      setPrintParams(density),
      startPrintJob(),
      alignPaperStart(),
      encodeRaster(bitmap),
      locate(type),
      stopPrintJob(),
    ]),
    epilogue: alignPaperEnd(),
  };
}

export function chunkBytes(bytes, size = CHUNK_SIZE) {
  const out = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.subarray(i, i + size));
  return out;
}

/**
 * ff03 알림 해석.
 *   01 04 → 창을 4로 설정 (연결 직후)
 *   01 nn → nn 만큼 추가 (청크 하나 받을 때마다 01 01)
 *   그 외(예: 02 DC 00 = MTU 220) → 크레딧 아님.
 * 첫 바이트를 안 보고 둘째 바이트만 읽으면 220 크레딧으로 오인해 흐름 제어가 꺼진다.
 */
export function readGrant(bytes) {
  if (!bytes || bytes.length < 2 || bytes[0] !== 0x01) return null;
  return bytes[1] === 0x04 ? { set: 4 } : { add: bytes[1] };
}

/** 출력 가능한 ASCII 만 추린 문자열 (없으면 null) */
export function decodeText(bytes) {
  let s = '';
  for (const b of bytes ?? []) if (b >= 0x20 && b <= 0x7e) s += String.fromCharCode(b);
  s = s.trim();
  return s.length > 0 ? s : null;
}

/** ff01 의 "OK"(4F 4B) = 작업을 다 소화했다 */
export const isDoneReply = (bytes) => decodeText(bytes) === 'OK';

/** 배터리 응답 `00 <퍼센트>` → 0~100, 해석 불가면 null */
export function decodeBattery(bytes) {
  if (!bytes || bytes.length === 0) return null;
  const last = bytes[bytes.length - 1];
  return last <= 100 ? last : null;
}

/**
 * 마지막 바이트를 보낸 뒤 "OK" 를 기다릴 시간.
 * 실측 속도의 2배 — 덜 기다리면 아직 인쇄 중인 프린터에 다음 작업이 들어간다.
 */
export function printDurationMs(heightDots) {
  return (Math.max(0, heightDots) / PRINT_ROWS_PER_SECOND) * 2000;
}
