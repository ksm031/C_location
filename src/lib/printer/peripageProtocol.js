/**
 * PeriPage A6 통신 규격 (바이트 만들기만 — 블루투스 없음).
 *
 * 제조사 공식 문서는 없다. 아래 바이트는 공개된 분석 자료에 적힌 "사실"만 가져왔고
 * 코드는 가져오지 않았다 (자료마다 라이선스가 달라서 — THIRD_PARTY.md 참고).
 *   - bitrate16/peripage-python      명령 바이트 (시작 · 진하기 · 래스터 · 이송)
 *   - aaa4xu/peripage  docs/ble_protocol_v1.36.md   BLE 구조, 흐름 제어, 끝 표시와 응답
 *   - gulp79/peripage-Web-editor     브라우저(Web Bluetooth)에서 같은 순서로 인쇄한 기록
 *
 * P50 과 같은 계열이라 BLE 구조가 같다 (FF00 서비스, FF01 응답, FF02 쓰기, FF03 흐름 제어).
 * 그림은 P50 과 달리 압축 없이 표준 ESC/POS 래스터(GS v 0)로 보낸다.
 *
 * 검증 상태: 실기기에서 연속 용지 인쇄는 됐다 (2026-12-24). 나머지는 THIRD_PARTY.md 의 표 참고. 동작이 다르면 고칠 곳은 이 파일이다.
 */
import { cmdRasterBand, cmdFeedDots } from './escpos.js';
import { concatBytes } from './p50Protocol.js';

/** 광고 이름 접두어. 관측된 이름: PeriPage_XXXX_BLE (서비스 UUID 는 광고하지 않는다) */
export const NAME_PREFIXES = ['PeriPage', 'Peripage', 'PERIPAGE', 'PPG'];

/**
 * 한 번에 쓰는 바이트 수의 상한. 프린터가 FF03 으로 알려주는 값(관측: 100)이 더 작으면 그쪽을 따른다.
 * Web Bluetooth 는 실제 전송 한계를 알려주지 않아서 P50 에서 쓰는 90 에 맞췄다.
 */
export const CHUNK_SIZE = 90;

/**
 * 그림을 이만큼씩 잘라 블록마다 "시작 + 래스터 헤더 + 데이터"로 보낸다.
 *  - 참고한 구현들이 모두 블록마다 시작 명령을 다시 보낸다 (블록 길이는 255행 이하)
 *  - 취소는 블록 사이에서만 한다 → 프린터가 그림 데이터를 기다리는 상태로 남지 않는다
 */
export const BLOCK_ROWS = 96;

/** 진하기 0(연하게) · 1(보통) · 2(진하게) */
export const MIN_DENSITY = 0;
export const MAX_DENSITY = 2;
export const DEFAULT_DENSITY = 1;
export const DENSITY_LABELS = ['연하게', '보통', '진하게'];

/**
 * 처음 허용량을 못 받았을 때 가정하는 값.
 * 분석된 두 펌웨어의 처음 허용량이 4(V1.36)와 7(V1.22)이라 작은 쪽을 쓴다.
 */
export const ASSUMED_INITIAL_CREDITS = 4;

/** 10 FF FE 01 + 0 열두 개 — 인쇄 시작 허용 (응답 없음) */
export const cmdStart = () => Uint8Array.of(0x10, 0xff, 0xfe, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

/** 10 FF FE 45 — 작업 끝 표시. 프린터가 여기까지 읽으면 FF01 로 AA 를 보낸다 */
export const cmdEnd = () => Uint8Array.of(0x10, 0xff, 0xfe, 0x45);

/**
 * 1D 0C — 그림 뒤에 다음 용지 경계(스티커 사이 틈)를 찾아 멈춘다. **실험용이다.**
 * 근거: 펌웨어 V1.22 분석(aaa4xu)의 "빈 행 넷 + 경계 찾기", 제조사 앱 분석(0x0aa/peripage-python)의
 * "라벨 모드에서 그림 뒤에 보내는 명령". 둘 다 실기기로 시험했다는 기록은 없다.
 * 용지 종류 설정(10 FF 10 03 n)은 보내지 않는다: 펌웨어마다 번호가 다르다는 분석이 있고 프린터에 설정이 남는다.
 */
export const cmdSeekGap = () => Uint8Array.of(0x1d, 0x0c);

/**
 * FF01 의 "OK" — 경계 찾기를 마쳤다 (V1.22 분석: 경계 찾기를 넣은 작업은 끝 표시에 AA 로 답하지 않고,
 * 찾기가 끝난 뒤 OK 를 보낸다). 진하기 명령의 응답도 "OK" 라서, 꼬리를 보낸 뒤에 온 것만 이 뜻으로 읽는다.
 */
export const isSeekDoneReply = (bytes) => Boolean(bytes) && bytes.length === 2 && bytes[0] === 0x4f && bytes[1] === 0x4b;

/** 10 FF 10 00 n — 진하기 (FF01 로 "OK" 가 온다) */
export function cmdDensity(level = DEFAULT_DENSITY) {
  const n = Math.max(MIN_DENSITY, Math.min(MAX_DENSITY, Math.round(Number(level))));
  return Uint8Array.of(0x10, 0xff, 0x10, 0x00, Number.isFinite(n) ? n : DEFAULT_DENSITY);
}

/**
 * FF03 `01 N` — 쓰기 허용 N 개 추가. N=0 은 "잠시 멈춤"이고, 다시 양수가 올 때까지 기다린다.
 * (P50 과 달리 04 를 "4개로 맞춤"으로 읽지 않는다 — 여기서는 항상 더하기다)
 */
export function readGrant(bytes) {
  if (!bytes || bytes.length < 2 || bytes[0] !== 0x01) return null;
  return { add: bytes[1] };
}

/** FF03 `02 lo hi` — 한 번에 쓸 수 있는 바이트 수 (아니면 null) */
export function readPacketBytes(bytes) {
  if (!bytes || bytes.length < 3 || bytes[0] !== 0x02) return null;
  const n = bytes[1] | (bytes[2] << 8);
  return n > 0 ? n : null;
}

/**
 * FF01 의 AA = 프린터가 끝 표시까지 읽었다.
 * 종이가 실제로 나왔다는 뜻은 아니다 (분석 자료에 용지가 안 움직였는데도 AA 가 온 기록이 있다).
 */
export const isEndReply = (bytes) => Boolean(bytes) && Array.from(bytes).includes(0xaa);

/**
 * 라벨 한 장 → 보낼 바이트.
 * @returns {{ setup: Uint8Array, blocks: Uint8Array[], tail: Uint8Array }}
 *   setup  진하기 (작업 앞에 한 번)
 *   blocks 블록마다 시작 + 래스터 — 하나하나가 완결된 명령 묶음
 *   tail   뒤 여백 이송 + 끝 표시. paper 가 'gap' 이면 (실험) 이송 대신 다음 틈 찾기 + 끝 표시
 */
export function buildJob(bitmap, { density = DEFAULT_DENSITY, feedAfterDots = 0, paper = 'continuous' } = {}) {
  const blocks = [];
  for (let y = 0; y < bitmap.heightDots; y += BLOCK_ROWS) {
    const rows = Math.min(BLOCK_ROWS, bitmap.heightDots - y);
    blocks.push(concatBytes([cmdStart(), cmdRasterBand(bitmap, y, rows)]));
  }
  return {
    setup: cmdDensity(density),
    blocks,
    tail: concatBytes([paper === 'gap' ? cmdSeekGap() : cmdFeedDots(feedAfterDots), cmdEnd()]),
  };
}
