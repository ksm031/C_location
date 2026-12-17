/**
 * 스티커(갭 라벨) 용지 — 한 장씩 떨어져 있고 사이에 틈이 있는 롤.
 * 연속 용지와 달리 한 장의 높이가 정해져 있어서, 그림을 그 안에 넣고
 * 한 장 찍을 때마다 정확히 "라벨 높이 + 틈"만큼 움직여야 다음 장도 제자리에 찍힌다.
 *
 * 다음 장의 자리를 맞추는 방법은 프린터마다 다르다 (printers.js 의 labelFeed):
 *
 *   'sensor'  프린터가 틈을 감지해 스스로 맞춘다 (P50 의 갭 용지 모드).
 *             라벨 전체 높이를 그림으로 보내고 이송은 프린터에 맡긴다.
 *
 *   'pitch'   틈 감지 명령을 확인하지 못한 프린터. 정해진 길이만큼만 움직인다.
 *             사람이 라벨 끝(틈)을 절취선에 맞춰 두면, 헤드는 그보다 안쪽에 있어서
 *             라벨 위쪽 topMm 만큼은 찍을 수 없다. 그 아래에만 찍고,
 *             남은 길이(틈 + topMm)를 더 내보내 다음 틈을 다시 절취선에 놓는다.
 *
 *                 ┌──────────── 라벨 높이 ────────────┐┌ 틈 ┐
 *                 │  topMm (빈 자리) │   인쇄 영역      ││    │
 *                 └──────────────────┴─────────────────┘└────┘
 *                  그림 = 높이 − topMm      이송 = 틈 + topMm
 *
 *             한 장에 움직이는 길이는 topMm 과 상관없이 항상 "높이 + 틈" 이다.
 *
 * 순수 함수만 둔다 → node --test 로 검증.
 */
import { DOTS_PER_MM } from '../printer/bitmap.js';

export const MIN_LABEL_HEIGHT_MM = 10;
export const MAX_LABEL_HEIGHT_MM = 100;
export const MAX_LABEL_GAP_MM = 10;
/** 위 여백을 아무리 크게 잡아도 이만큼은 인쇄 영역으로 남긴다 */
export const MIN_PRINT_AREA_MM = 8;

/** 프린터 설정에 넣는 기본값. 50×30mm 스티커 기준 — 틈과 위 여백은 실물로 맞춰야 한다 */
export const LABEL_PAPER_DEFAULTS = { paper: 'continuous', labelHeightMm: 30, labelGapMm: 2, labelTopMm: 12 };

const num = (value, fallback) => {
  const n = Number(value);
  return value === '' || value == null || !Number.isFinite(n) ? fallback : n;
};
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

/**
 * 스티커 용지로 찍을 때의 치수. 연속 용지면 null.
 *
 * @param {object} cfg        프린터 설정 { paper, labelHeightMm, labelGapMm, labelTopMm }
 *                            입력 중에는 빈 문자열이 올 수 있다 → 기본값으로 본다
 * @param {'sensor'|'pitch'} labelFeed
 * @returns null | {
 *   paper: 'gap' | 'continuous'   드라이버에 넘길 용지 종류
 *   pageDots   그림 높이 (이 높이에 딱 맞춰 그린다)
 *   feedDots   그림 뒤에 더 내보낼 길이
 *   heightMm, gapMm, topMm   범위에 맞춘 값 (topMm 은 sensor 면 0)
 * }
 */
export function labelPaperPlan(cfg, labelFeed) {
  if (cfg?.paper !== 'label') return null;
  const d = LABEL_PAPER_DEFAULTS;
  const heightMm = clamp(num(cfg.labelHeightMm, d.labelHeightMm), MIN_LABEL_HEIGHT_MM, MAX_LABEL_HEIGHT_MM);
  const gapMm = clamp(num(cfg.labelGapMm, d.labelGapMm), 0, MAX_LABEL_GAP_MM);
  const heightDots = Math.round(heightMm * DOTS_PER_MM);
  const gapDots = Math.round(gapMm * DOTS_PER_MM);

  if (labelFeed === 'sensor') {
    return { paper: 'gap', pageDots: heightDots, feedDots: 0, heightMm, gapMm, topMm: 0 };
  }
  const topMm = clamp(num(cfg.labelTopMm, d.labelTopMm), 0, Math.max(0, heightMm - MIN_PRINT_AREA_MM));
  const topDots = Math.round(topMm * DOTS_PER_MM);
  return { paper: 'continuous', pageDots: heightDots - topDots, feedDots: gapDots + topDots, heightMm, gapMm, topMm };
}

/**
 * 정해진 높이에 넣으려고 줄여 보는 순서. 앞에서부터 시도해 처음 들어가는 것을 쓴다.
 *
 * QR 은 스캔이 먼저다: 한 칸 4dot(0.5mm) 이상을 지키는 동안은 글자를 줄이고(0.7배까지),
 * 그래도 안 되면 3dot 로 내리고, 그 다음에야 글자를 더 줄인다.
 * 2dot 는 맨 마지막에만 허용한다 (스캔 한계에 가깝다).
 *
 * @param {boolean} isQr
 * @returns {{ scale: number, qrMaxModuleDots?: number }[]}
 */
export function fitSteps(isQr) {
  const scales = [1, 0.9, 0.8, 0.7, 0.6, 0.5];
  if (!isQr) return scales.map(scale => ({ scale }));
  const readable = scales.filter(s => s >= 0.7);
  const small = scales.filter(s => s < 0.7);
  const steps = [];
  for (const scale of readable) for (let m = 7; m >= 4; m--) steps.push({ scale, qrMaxModuleDots: m });
  for (const scale of readable) steps.push({ scale, qrMaxModuleDots: 3 });
  for (const scale of small) for (let m = 7; m >= 3; m--) steps.push({ scale, qrMaxModuleDots: m });
  steps.push({ scale: scales[scales.length - 1], qrMaxModuleDots: 2 });
  return steps;
}
