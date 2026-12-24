import { useState, useEffect, useMemo, useRef } from 'react';
import { paintBitmap, MIN_WIDTH_DOTS } from '../lib/label/renderLabel';
import { isIOS } from '../lib/printer/p50Ble';
import { DOTS_PER_MM, placeOnHead } from '../lib/printer/bitmap';
import { PRINTERS, printerById, labelFeedFor, dialectFor, headFor, releaseOthers } from '../lib/printer/printers';
import { labelPaperPlan, MIN_LABEL_HEIGHT_MM, MAX_LABEL_HEIGHT_MM, MAX_LABEL_GAP_MM } from '../lib/label/labelPaper';
import { notify } from '../lib/toast';
import { explainError } from '../lib/printer/explainError';

const SETTINGS_KEY = 'ps_print_settings';

/**
 * 저장된 설정: { printer: 'p50', p50: { density, feedMm, widthMm, align }, peripage: { … }, peripage304: { … }, bixolon: { … }, m220: { … } }
 * 진하기·뒤 여백·인쇄 폭은 프린터와 용지마다 달라서 프린터별로 따로 둔다.
 *   feedMm  = 인쇄가 끝난 자리(헤드)에서 절취 칼날까지 용지를 더 내보내는 길이
 *   widthMm = 인쇄 폭. 헤드(48mm, M220 은 72mm)보다 좁은 용지를 쓸 때 줄인다
 *   labelHeightMm · labelGapMm · labelTopMm = 스티커(갭 라벨) 용지의 치수 — 뜻은 lib/label/labelPaper.js.
 *             스티커에 찍는 화면(labelPaper)에서만 쓴다
 *   labelSeek = (실험) 프린터의 틈 감지를 쓴다 — 이 선택지가 있는 프린터에서만 (printers.js 의 labelSeekOption)
 *   dialect = 명령 방식 — 고를 수 있는 프린터에서만 (printers.js 의 dialects)
 * 모두 실물로 맞춰야 하는 값이라 설정에서 바꿀 수 있게 둔다.
 */
function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') ?? {}; } catch { /* 기본값으로 */ }
  const out = { printer: printerById(saved.printer).id };
  for (const p of PRINTERS) out[p.id] = { ...p.defaults, ...(saved[p.id] ?? {}) };
  // 프린터가 P50 하나뿐일 때 저장한 값 (진하기·뒤 여백이 바로 아래에 있었다)
  if (saved.p50 == null) {
    if (saved.density != null) out.p50.density = saved.density;
    if (saved.feedMm != null) out.p50.feedMm = saved.feedMm;
  }
  return out;
}

const ALIGN_LABEL = { left: '왼쪽', center: '가운데', right: '오른쪽' };

/**
 * 인쇄 패널 — 미리보기 + 프린터 고르기 + 블루투스 인쇄 (프린터 종류는 lib/printer/printers.js).
 * 무엇을 찍을지는 모른다: 그림은 render 가 만들어 준다. 라벨 인쇄 창과 바코드 인쇄 탭이 같이 쓴다.
 *
 * 높이가 정해진 세로 flex 상자 안에 넣는다 (본문은 스크롤, 아래 버튼 줄은 고정).
 *
 * @param {(widthDots: number, pageDots?: number, pageTopDots?: number, dotsPerMm?: number) => object|null} render
 *        크기는 모두 8 dots/mm 기준으로 준다. dotsPerMm = 프린터 해상도 (8 또는 12) — 그림은 그 해상도로 만들어 돌려줘야 한다.
 *        인쇄 폭을 받아 { bitmap, lengthMm, warning? } 를 돌려준다. 찍을 내용이 없으면 null,
 *        만들 수 없으면 { error }. 값이 바뀔 때만 새 함수가 오도록 useCallback 으로 감싸서 넘긴다.
 *        스티커 용지일 때는 pageDots(그림 높이)도 온다 → 그 높이에 딱 맞춘 그림을 돌려줘야 한다.
 *        pageTopDots = 스티커 맨 위에서 그림이 시작되는 곳까지 (세로 가운데를 스티커 전체 기준으로 잡으라고 준다).
 * @param {{ key, title, copies, render }[]} [jobs]
 *        여러 가지 라벨을 한 번에 찍을 때. 주면 인쇄 버튼이 이 목록을 차례로 찍는다 (copies 가 0 인 것은 건너뜀).
 *        각 render 는 위의 render 와 같은 모양. 이때 render 는 미리보기에만 쓰인다.
 * @param {boolean}   labelPaper  스티커(갭 라벨) 용지에 찍는다 (연속 용지가 아니라). render 가 pageDots 를 지킬 때만 켠다
 * @param {string}    fileName    "이미지 저장" 파일 이름 (확장자 제외)
 * @param {ReactNode} top         미리보기 위에 놓을 것 (입력 칸 등)
 * @param {boolean}   split       top 이 긴 목록일 때. 목록에 따로 스크롤을 두지 않고도 미리보기가 계속 보이게
 *                                넓은 화면에서는 두 칸으로 나누고, 좁은 화면에서는 미리보기를 아래쪽에 붙여 둔다
 * @param {string}    context     같은 창이 여러 화면(탭)에 쓰일 때 지금 화면의 이름. 바뀌면 멈춰 둔 대기열을 버린다
 * @param {ReactNode} options     매수 옆에 놓을 선택 항목
 * @param {number}    copies      매수를 밖에서 정할 때. 주면 여기서는 매수 버튼을 그리지 않는다
 * @param {string}    emptyText   찍을 내용이 없을 때 미리보기 자리에 보일 말
 * @param {function}  onPrinted   인쇄가 끝났을 때
 * @param {function}  onClose     주면 "닫기" 버튼을 그린다
 */
export default function PrintPanel({
  render, jobs, fileName = 'label', top = null, options = null, copies: copiesProp, labelPaper = false,
  emptyText = '인쇄할 내용이 없습니다', onPrinted, onClose, split = false, context = null,
}) {
  const [settings, setSettings] = useState(loadSettings);
  const [ownCopies, setCopies] = useState(1);
  const copies = Math.max(1, Math.round(Number(copiesProp ?? ownCopies)) || 1);
  const [label, setLabel]     = useState(null);    // { bitmap, lengthMm, warning? }
  const [labelIssue, setLabelIssue] = useState(null); // 라벨을 만들 수 없는 이유
  const [phase, setPhase]     = useState('idle');  // idle | connecting | sending | printing
  const [progress, setProgress] = useState(0);
  const [batchStep, setBatchStep] = useState(null);   // 여러 가지를 찍는 중: { index, count }
  // 대기열: 보낼 장들을 이 화면이 쥐고 한 장씩 보낸다 (프린터로 넘어간 장은 되돌릴 수 없어서).
  // { rows: [{ title, copies, sent }], stopped: null | 'cancelled' | 'error' } — 여러 장일 때만 만든다
  const [spool, setSpool] = useState(null);
  const spoolWorkRef = useRef(null);   // 멈춘 뒤 이어 찍을 때 쓸 그림들 ([{ title, copies, sent, out }])
  const [error, setError]     = useState(null);
  const [warning, setWarning] = useState(null);
  const type    = printerById(settings.printer);
  const printer = type.driver;
  const cfg     = settings[type.id];
  const [deviceName, setDeviceName] = useState(printer.deviceName);
  const canvasRef = useRef(null);
  const abortRef  = useRef(null);

  const support = useMemo(() => type.support(), [type]);
  const busy = phase !== 'idle';

  // 여러 가지 라벨을 한 번에 찍는 화면이면: 찍을 것(1장 이상)만 추린다
  const batch = Array.isArray(jobs);
  const queue = useMemo(
    () => (batch ? jobs.filter(j => Math.round(Number(j.copies)) > 0).map(j => ({ ...j, copies: Math.round(Number(j.copies)) })) : []),
    [batch, jobs],
  );
  const queueSheets = queue.reduce((n, j) => n + j.copies, 0);
  const canPrint = batch ? queue.length > 0 : Boolean(label);

  const save = (next) => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* 저장 못 해도 인쇄는 된다 */ }
    return next;
  };
  /** 지금 고른 프린터의 설정을 바꾼다 */
  const update = (patch) => setSettings(prev => save({
    ...prev,
    [prev.printer]: { ...prev[prev.printer], ...patch },
  }));
  const choosePrinter = (id) => {
    setError(null);
    setWarning(null);
    releaseOthers(id);
    setSettings(prev => save({ ...prev, printer: printerById(id).id }));
  };

  // 프린터 종류가 바뀌면 그 프린터의 연결 상태를 보여준다. 전에 허용해 둔 프린터는 다시 잡는다.
  useEffect(() => {
    let alive = true;
    setDeviceName(printer.deviceName);
    if (support === 'ok' && printer.restore) {
      printer.restore().then(() => { if (alive) setDeviceName(printer.deviceName); });
    }
    return () => { alive = false; };
  }, [printer, support]);

  // 헤드: 한 줄의 점 수와 해상도. 아래의 크기(폭·높이·여백)는 모두 8 dots/mm 기준으로 다루고,
  // 그림을 그릴 때와 프린터로 보낼 때만 실제 해상도로 바꾼다 (203dpi 면 그대로, 304dpi 면 1.5배)
  const head = headFor(type);
  const dotScale = head.dotsPerMm / DOTS_PER_MM;
  const headWidthDots = Math.round(head.headDots / dotScale);

  // 인쇄 폭 (mm → dots). 입력 중에는 빈 값·범위 밖 값이 올 수 있어 여기서 맞춘다.
  const widthDots = Math.max(MIN_WIDTH_DOTS, Math.min(headWidthDots, Math.round((Number(cfg.widthMm) || 0) * DOTS_PER_MM) || headWidthDots));

  // 스티커 용지에 찍는 화면이면 그 치수 (연속 용지면 null)
  const labelFeed = labelFeedFor(type, cfg);   // 'sensor' | 'seek' | 'pitch'
  const dialect = dialectFor(type, cfg);       // 명령 방식을 고를 수 있는 프린터에서만 (아니면 undefined)
  const sticker = useMemo(
    () => (labelPaper ? labelPaperPlan(cfg, labelFeed) : null),
    [labelPaper, cfg, labelFeed],
  );
  const pageDots = sticker?.pageDots ?? null;
  const pageTopDots = sticker?.topDots ?? 0;

  // 미리보기 = 실제로 보낼 비트맵
  useEffect(() => {
    let rendered = null;
    try {
      rendered = render(widthDots, pageDots ?? undefined, pageTopDots, head.dotsPerMm);
    } catch (e) {
      console.error('라벨 그리기 오류', e);
      rendered = { error: '라벨을 그리지 못했습니다' };
    }
    const ok = Boolean(rendered?.bitmap);
    setLabel(ok ? rendered : null);
    setLabelIssue(ok ? null : (rendered?.error ?? null));
    if (ok && canvasRef.current) paintBitmap(canvasRef.current, rendered.bitmap);
  }, [render, widthDots, pageDots, pageTopDots, head.dotsPerMm]);

  // 멈춰 둔 대기열은 그때의 프린터·용지 치수로 만든 그림이다 → 그 조건이 바뀌면 버린다.
  // 한 가지만 찍는 화면(직접 입력)은 대기열에 상품 이름이 없어서, 내용을 고치면 무엇이 남았는지 알 수 없다 → 같이 버린다
  const singleRender = batch ? null : render;
  useEffect(() => {
    spoolWorkRef.current = null;
    setSpool(prev => (prev?.stopped ? null : prev));
  }, [type.id, widthDots, pageDots, pageTopDots, head.dotsPerMm, labelFeed, singleRender, context]);
  const dropSpool = () => { spoolWorkRef.current = null; setSpool(null); setError(null); setWarning(null); };

  // 창을 닫으면 진행 중인 인쇄를 멈춘다
  useEffect(() => () => abortRef.current?.abort(), []);

  // 스티커 용지는 한 장에 "라벨 높이 + 틈"만큼 움직이도록 이송 길이가 정해진다
  const feedDots  = sticker ? sticker.feedDots : Math.round(Math.max(0, Number(cfg.feedMm) || 0) * DOTS_PER_MM);
  const totalMm   = label ? Math.round(label.lengthMm + feedDots / DOTS_PER_MM) : 0;
  const estSec    = label && type.rowsPerSecond ? Math.ceil((label.bitmap.heightDots + feedDots * dotScale) / type.rowsPerSecond) : null;
  const narrow    = widthDots < headWidthDots;   // 헤드보다 좁게 찍는 중 → 어느 쪽에 붙일지가 인쇄에 반영된다

  /** @param {boolean} resume  멈춘 대기열의 남은 장만 이어서 찍는다 */
  const handlePrint = async ({ acceptAll = false, rechoose = false, resume = false } = {}) => {
    if (busy || (resume ? !spoolWorkRef.current : !canPrint)) return;
    setError(null);
    setWarning(null);
    setProgress(0);

    // 찍을 그림을 먼저 다 만든다 — 하나라도 못 만들면 아무것도 찍지 않는다.
    // (기기 선택 창은 버튼을 누른 직후에만 뜨므로, 여기까지는 기다림(await) 없이 끝내야 한다)
    let work;
    try {
      work = resume
        ? spoolWorkRef.current.filter(w => w.copies > w.sent).map(w => ({ title: w.title, copies: w.copies - w.sent, out: w.out }))
        : batch
          ? queue.map(j => ({ title: j.title, copies: j.copies, out: j.render(widthDots, pageDots ?? undefined, pageTopDots, head.dotsPerMm) }))
          : [{ title: '', copies, out: label }];
    } catch (e) {
      console.error('라벨 그리기 오류', e);
      setError('라벨을 그리지 못했습니다');
      return;
    }
    const bad = work.find(w => !w.out?.bitmap);
    if (bad) {
      setError(`"${bad.title}" 라벨을 만들 수 없습니다. ${bad.out?.error ?? '인쇄할 내용이 없습니다'}\n이 상품의 수량을 0 으로 두면 나머지는 인쇄할 수 있습니다.`);
      return;
    }

    for (const w of work) w.sent = 0;
    const sheets = work.reduce((n, w) => n + w.copies, 0);
    const showSpool = () => setSpool(sheets > 1
      ? { rows: work.map(w => ({ title: w.title, copies: w.copies, sent: w.sent })), stopped: null }
      : null);
    spoolWorkRef.current = null;
    showSpool();

    const abort = new AbortController();
    abortRef.current = abort;
    let done = 0;   // 끝까지 보낸 가짓수
    try {
      // 기기 선택 창은 버튼을 누른 직후에만 뜬다 → 다른 await 보다 먼저
      releaseOthers(type.id);
      if (rechoose) printer.forget();
      if (!printer.deviceName) {
        setPhase('connecting');
        await printer.chooseDevice({ acceptAll });
        setDeviceName(printer.deviceName);
      }
      setPhase('connecting');
      // 프린터는 항상 헤드 폭 한 줄을 받는다 → 좁게 그린 라벨은 여백을 붙여 자리를 잡는다
      let acknowledged = true;
      for (const [index, w] of work.entries()) {
        if (batch) setBatchStep({ index, count: work.length });
        const result = await printer.print(placeOnHead(w.out.bitmap, head.headDots, cfg.align), {
          paper: sticker?.paper ?? 'continuous',
          density: cfg.density,
          dialect,
          copies: w.copies,
          feedAfterDots: Math.round(feedDots * dotScale),
          signal: abort.signal,
          onSheetSent: () => { w.sent = Math.min(w.copies, w.sent + 1); showSpool(); },
          onProgress: ({ phase: p, sent, total }) => {
            setPhase(p === 'transfer' ? 'sending' : 'printing');
            setProgress((index + (total > 0 ? sent / total : 0)) / work.length);
          },
        });
        if (!result.acknowledged) acknowledged = false;
        done = index + 1;
        w.sent = w.copies;
        showSpool();
      }
      setSpool(null);
      if (acknowledged) {
        notify(type.doneText, 'info');
        onPrinted?.();
        return;
      }
      setWarning('프린터가 완료 신호를 보내지 않았습니다. 라벨이 끝까지 나왔는지 확인해 주세요. 흐리거나 중간에 끊겼다면 배터리를 먼저 확인하세요.');
    } catch (e) {
      console.error('인쇄 오류', e);
      const cancelled = e?.name === 'AbortError';
      const sentSheets = work.reduce((n, w) => n + w.sent, 0);
      // 남은 장이 있으면 대기열에 그대로 두고, 이어서 찍을 수 있게 한다
      if (sheets > 1 && sentSheets < sheets) {
        spoolWorkRef.current = work;
        setSpool({ rows: work.map(w => ({ title: w.title, copies: w.copies, sent: w.sent })), stopped: cancelled ? 'cancelled' : 'error' });
      } else {
        setSpool(null);
      }
      if (cancelled && sheets > 1) {
        // 취소는 오류가 아니다 → 빨간 오류 칸(포트 다시 고르기 안내가 붙는다)이 아니라 알림으로
        setWarning(sentSheets > 0
          ? `${sheets}장 중 ${sentSheets}장을 보낸 뒤 취소했습니다. 이미 보낸 장은 끝까지 나옵니다.`
          : '인쇄를 취소했습니다. 보낸 장이 없습니다.');
      } else {
        const stoppedAt = work.length > 1
          ? `${work.length}가지 중 ${done}가지를 보낸 뒤 멈췄습니다 (멈춘 곳: "${work[done]?.title ?? ''}").\n`
          : '';
        setError(stoppedAt + explainError(e, type.link));
      }
    } finally {
      abortRef.current = null;
      setBatchStep(null);
      setPhase('idle');
    }
  };

  // 블루투스가 안 되는 브라우저용: 그림으로 내보내 다른 앱에서 인쇄
  const handleSaveImage = async () => {
    if (!label) return;
    const canvas = paintBitmap(document.createElement('canvas'), label.bitmap);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;
    const name = `${String(fileName).replace(/[^\w-]+/g, '_').slice(0, 60) || 'label'}.png`;
    const file = new File([blob], name, { type: 'image/png' });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
    } catch (e) {
      if (e?.name === 'AbortError') return;   // 공유 창을 닫음
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const phaseText = {
    connecting: '프린터에 연결하는 중...',
    sending:    batchStep ? `보내는 중 ${batchStep.index + 1}/${batchStep.count}` : `보내는 중 ${Math.round(progress * 100)}%`,
    printing:   batchStep ? `인쇄하는 중 ${batchStep.index + 1}/${batchStep.count}` : '인쇄하는 중...',
  }[phase];

  return (
    <>
        {/*
          split (긴 목록을 top 으로 받을 때): 스크롤 안에 스크롤을 두지 않는다.
           - 넓은 화면(lg 이상): 왼쪽에 목록, 오른쪽에 미리보기·프린터. 두 칸이 나란히 따로 움직인다
           - 좁은 화면: 한 줄로 흐르고, 미리보기만 화면 아래쪽에 붙어서 계속 보인다 (.print-preview-pin)
        */}
        <div className={split
          ? 'flex-1 min-h-0 overflow-y-auto p-5 lg:p-0 lg:overflow-hidden lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:grid-rows-[minmax(0,1fr)]'
          : 'flex-1 overflow-y-auto p-5 space-y-4'}
        >
          {split ? <div className="mb-4 lg:mb-0 lg:min-h-0 lg:overflow-y-auto lg:p-5">{top}</div> : top}

          <div className={split
            ? 'contents space-y-4 lg:block lg:min-h-0 lg:overflow-y-auto lg:p-5 lg:border-l lg:border-slate-200'
            : 'space-y-4'}
          >
          {/* 미리보기 — 길면 아래로 민다. 1mm = 5px (실제보다 조금 크게) */}
          <div className={`space-y-1.5 ${split ? 'print-preview-pin' : ''}`}>
            <div className="max-h-[46vh] overflow-y-auto rounded-lg border border-slate-200 bg-slate-100 p-3">
              {/* 스티커 용지: 위쪽의 찍을 수 없는 자리까지 넣어 한 장 모양으로 보여준다 */}
              <div
                className={`mx-auto max-w-full bg-white shadow-sm ${sticker ? 'rounded-lg overflow-hidden' : ''} ${label ? 'block' : 'hidden'}`}
                style={{ width: (widthDots / DOTS_PER_MM) * 5, paddingTop: sticker ? sticker.topMm * 5 : 0 }}
              >
                <canvas ref={canvasRef} className="block w-full h-auto" />
              </div>
              {!label && (
                <p className={`py-6 text-center text-xs ${labelIssue ? 'text-red-600' : 'text-slate-400'}`}>
                  {labelIssue ?? emptyText}
                </p>
              )}
            </div>
            {label && (
              <p className="text-xs text-slate-400">
                {`폭 ${Math.round(widthDots / DOTS_PER_MM)}mm × ${sticker ? `스티커 ${sticker.heightMm}mm${labelFeed === 'pitch' ? ` (틈 ${sticker.gapMm}mm)` : ''}` : `길이 ${totalMm}mm (뒤 여백 포함)`}${batch ? ` · 전체 ${queue.length}가지 ${queueSheets}장` : `${estSec != null ? ` · 약 ${estSec}초` : ''}${copies > 1 ? ` × ${copies}장` : ''}`}`}
              </p>
            )}
            {label?.warning && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{label.warning}</p>
            )}
          </div>

          {/* 인쇄 내용 */}
          {(options || (copiesProp == null && !batch)) && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-700">
              {options}
              {copiesProp == null && !batch && (
                <div className="flex items-center gap-2">
                  <span>매수</span>
                  <button
                    onClick={() => setCopies(c => Math.max(1, c - 1))}
                    className="w-8 h-8 rounded-lg border border-slate-200 hover:bg-slate-50"
                  >−</button>
                  <span className="w-5 text-center font-medium">{copies}</span>
                  <button
                    onClick={() => setCopies(c => Math.min(9, c + 1))}
                    className="w-8 h-8 rounded-lg border border-slate-200 hover:bg-slate-50"
                  >+</button>
                </div>
              )}
            </div>
          )}

          {/* 프린터 종류 */}
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <span className="flex-shrink-0">프린터</span>
            <select
              value={type.id}
              onChange={e => choosePrinter(e.target.value)}
              disabled={busy}
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm bg-white disabled:opacity-40"
            >
              {PRINTERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          {type.modelHint && <p className="text-xs text-slate-400">{type.modelHint}</p>}

          {/* 스티커 용지: 정해진 길이로만 내보내는 프린터는 시작 위치를 사람이 맞춰야 한다 */}
          {sticker && labelFeed === 'pitch' && (
            <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              인쇄 전에 스티커 끝(틈)을 절취선에 맞춰 주세요. {type.labelSeekOption ? '지금은 틈을 감지하지 않고' : '이 프린터는 틈을 감지하지 않고'} 스티커 한 장 길이만큼만 내보냅니다.
            </p>
          )}
          {sticker && labelFeed === 'seek' && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              {type.labelSeekText?.banner}
            </p>
          )}

          {/* 프린터 설정 — 한 번 맞추면 잘 안 건드린다 (프린터 종류마다 따로 저장) */}
          <details className="text-sm text-slate-600">
            <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-600 select-none">프린터 설정</summary>
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <label className="flex items-center gap-3">
                  <span className="w-20 flex-shrink-0 text-xs">인쇄 폭(mm)</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={MIN_WIDTH_DOTS / DOTS_PER_MM}
                    max={headWidthDots / DOTS_PER_MM}
                    value={cfg.widthMm}
                    onChange={e => update({ widthMm: e.target.value === '' ? '' : Number(e.target.value) || 0 })}
                    onBlur={() => update({ widthMm: Math.round(widthDots / DOTS_PER_MM) })}
                    className="w-20 border border-slate-200 rounded-lg px-2 py-1 text-center"
                  />
                </label>
                {/* 위치는 항상 보여준다 — 폭을 줄여야만 나타나면 이 프린터만 못 고르는 것처럼 보인다 */}
                <select
                  value={cfg.align}
                  onChange={e => update({ align: e.target.value })}
                  aria-label="인쇄 위치"
                  className="border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white"
                >
                  {Object.entries(ALIGN_LABEL).map(([v, l]) => <option key={v} value={v}>{l}에 맞춤</option>)}
                </select>
                <span className="text-xs text-slate-400">
                  {MIN_WIDTH_DOTS / DOTS_PER_MM}~{headWidthDots / DOTS_PER_MM}mm (이 프린터의 헤드 폭이 {headWidthDots / DOTS_PER_MM}mm) ·{' '}
                  {narrow
                    ? '한쪽이 잘리면 위치를 바꿔 보세요'
                    : '용지가 좁아 양옆이 잘리면 폭을 줄이세요. 위치는 폭을 줄였을 때 적용됩니다'}
                </span>
              </div>
              {type.density && (
                <label className="flex items-center gap-3">
                  <span className="w-20 flex-shrink-0 text-xs">진하기 {type.density.labels?.[cfg.density] ?? cfg.density}</span>
                  <input
                    type="range"
                    min={type.density.min}
                    max={type.density.max}
                    value={cfg.density}
                    onChange={e => update({ density: Number(e.target.value) })}
                    className="flex-1 accent-emerald-600"
                  />
                </label>
              )}
              {type.dialects && (
                <div className="space-y-1">
                  <label className="flex items-center gap-3">
                    <span className="w-20 flex-shrink-0 text-xs">명령 방식</span>
                    <select
                      value={dialect}
                      onChange={e => update({ dialect: e.target.value })}
                      aria-label="명령 방식"
                      className="border border-slate-200 rounded-lg px-2 py-1 text-sm bg-white"
                    >
                      {type.dialects.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
                    </select>
                  </label>
                  <p className="text-xs text-slate-400">{type.dialects.find(d => d.id === dialect)?.hint}</p>
                </div>
              )}
              {sticker && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                    <span className="w-20 flex-shrink-0">스티커</span>
                    <label className="flex items-center gap-2">
                      <span>높이(mm)</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min={MIN_LABEL_HEIGHT_MM}
                        max={MAX_LABEL_HEIGHT_MM}
                        value={cfg.labelHeightMm}
                        onChange={e => update({ labelHeightMm: e.target.value })}
                        onBlur={() => update({ labelHeightMm: sticker.heightMm })}
                        aria-label="스티커 높이(mm)"
                        className="w-16 border border-slate-200 rounded-lg px-2 py-1 text-center text-sm bg-white"
                      />
                    </label>
                    {/* 틈은 정해진 길이로 내보낼 때만, 위 여백은 프린터가 스티커 시작점으로 되돌아가지 않을 수 있을 때 쓴다 */}
                    {labelFeed === 'pitch' && (
                      <label className="flex items-center gap-2">
                        <span>틈(mm)</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          max={MAX_LABEL_GAP_MM}
                          step="0.5"
                          value={cfg.labelGapMm}
                          onChange={e => update({ labelGapMm: e.target.value })}
                          onBlur={() => update({ labelGapMm: sticker.gapMm })}
                          aria-label="스티커 사이 틈(mm)"
                          className="w-16 border border-slate-200 rounded-lg px-2 py-1 text-center text-sm bg-white"
                        />
                      </label>
                    )}
                    {labelFeed !== 'sensor' && (
                      <label className="flex items-center gap-2">
                        <span>위 여백(mm)</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          max={MAX_LABEL_HEIGHT_MM}
                          value={cfg.labelTopMm}
                          onChange={e => update({ labelTopMm: e.target.value })}
                          onBlur={() => update({ labelTopMm: sticker.topMm })}
                          aria-label="스티커 위 여백(mm)"
                          className="w-16 border border-slate-200 rounded-lg px-2 py-1 text-center text-sm bg-white"
                        />
                      </label>
                    )}
                  </div>
                  <p className="text-xs text-slate-400">
                    {labelFeed === 'sensor'
                      ? '프린터가 스티커 사이 틈을 감지해 자리를 맞춥니다. 롤을 새로 끼운 뒤 첫 장은 어긋날 수 있습니다.'
                      : labelFeed === 'seek'
                      ? '인쇄 뒤 프린터가 다음 틈을 찾아 멈춥니다. 위 여백은 스티커 맨 위에서 인쇄가 시작되는 곳까지의 거리입니다. 0 으로 두고 찍어 보고, 내용이 아래로 밀리거나 다음 장으로 넘어가면 밀린 만큼(mm) 넣으세요.'
                      : '찍을수록 위치가 밀리면 틈을 조정하고, 아래쪽이 잘리면 위 여백을 늘리세요. 위 여백은 절취선에서 헤드까지의 거리라 그만큼 스티커 위쪽이 빕니다.'}
                  </p>
                  {type.labelSeekOption && (
                    <div className="pt-1 space-y-1">
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={Boolean(cfg.labelSeek)}
                          onChange={e => update({ labelSeek: e.target.checked })}
                          className="accent-emerald-600"
                        />
                        <span>{type.labelSeekText?.label}</span>
                      </label>
                      <p className="text-xs text-slate-400">
                        {type.labelSeekText?.note}
                      </p>
                    </div>
                  )}
                </div>
              )}
              {!sticker && <label className="flex items-center gap-3">
                <span className="w-20 flex-shrink-0 text-xs">뒤 여백(mm)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="60"
                  value={cfg.feedMm}
                  onChange={e => update({ feedMm: e.target.value === '' ? '' : Math.max(0, Math.min(60, Number(e.target.value) || 0)) })}
                  className="w-20 border border-slate-200 rounded-lg px-2 py-1 text-center"
                />
                <span className="text-xs text-slate-400">내용이 잘려 나오면 늘리고, 빈 종이가 많이 나오면 줄이세요</span>
              </label>}
              {deviceName && (
                <div className="flex items-center gap-3 text-xs">
                  <span className="w-20 flex-shrink-0">프린터</span>
                  <span className="font-mono text-slate-700">{deviceName}</span>
                  <button
                    onClick={() => handlePrint({ rechoose: true })}
                    disabled={busy}
                    className="text-blue-600 hover:underline disabled:opacity-40"
                  >
                    다른 프린터로 인쇄
                  </button>
                </div>
              )}
            </div>
          </details>

          {/* Bixolon: 처음 한 번은 PC 블루투스 설정에서 등록해야 목록에 뜬다 */}
          {support === 'ok' && type.link === 'serial' && !deviceName && (
            <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              처음 쓸 때는 PC 의 블루투스 설정에서 프린터를 먼저 등록(페어링)해 주세요. 그 뒤 "연결 후 인쇄"를 누르면 목록에 나옵니다.
            </p>
          )}

          {/* 이 브라우저에서 블루투스 인쇄가 안 될 때 */}
          {support !== 'ok' && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 space-y-1">
              {support === 'insecure' ? (
                <p>블루투스 인쇄는 https 주소에서만 됩니다.</p>
              ) : support === 'pc-only' ? (
                <>
                  <p className="font-medium">{type.label.replace(/\s*\(.*\)$/, '')} 는 PC 에서만 인쇄할 수 있습니다.</p>
                  <p>PC 의 크롬이나 엣지에서 이 페이지를 열어 주세요. 휴대폰에서는 다른 프린터를 고르거나 아래 "이미지 저장"으로 내보낼 수 있습니다.</p>
                </>
              ) : type.link === 'serial' ? (
                <p>이 브라우저는 {type.label.replace(/\s*\(.*\)$/, '')} 인쇄를 지원하지 않습니다. PC 의 크롬이나 엣지(117 이상)에서 열어 주세요.</p>
              ) : isIOS() ? (
                <>
                  <p className="font-medium">아이폰의 사파리·크롬에서는 블루투스 인쇄가 안 됩니다.</p>
                  <p>
                    <a
                      href="https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-medium"
                    >
                      Bluefy
                    </a>
                    {' '}앱을 설치하고 그 안에서 이 페이지를 열어 주세요. 또는 아래 "이미지 저장"으로 내보낼 수 있습니다.
                  </p>
                </>
              ) : (
                <p>이 브라우저는 블루투스 인쇄를 지원하지 않습니다. 안드로이드 크롬이나 PC 크롬에서 열어 주세요.</p>
              )}
            </div>
          )}

          {warning && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{warning}</p>
          )}
          {error && (
            <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 space-y-1">
              <p className="whitespace-pre-line">{error}</p>
              {support === 'ok' && !busy && (
                <button onClick={() => handlePrint({ acceptAll: true, rechoose: true })} className="underline font-medium">
                  {type.link === 'serial' ? '모든 포트 보기 (COM · USB 포함)' : '모든 기기 보기'}
                </button>
              )}
            </div>
          )}
          </div>
        </div>

        {/* 대기열 — 여러 장을 찍는 동안과, 멈춘 뒤 남은 장이 있을 때 */}
        {spool && (() => {
          const total = spool.rows.reduce((n, r) => n + r.copies, 0);
          const sent = spool.rows.reduce((n, r) => n + r.sent, 0);
          const waiting = spool.rows.filter(r => r.sent < r.copies);
          const [current, next] = waiting;
          return (
            <div className="px-5 pb-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 space-y-1" role="status" aria-label="인쇄 대기열">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-medium text-slate-700">대기열 · {total}장 중 {sent}장 보냄</span>
                  <span className="whitespace-nowrap">남은 {total - sent}장</span>
                </div>
                {current?.title && (
                  <div className="truncate">
                    {spool.stopped ? '멈춘 곳' : '지금'}: {current.title} ({current.sent}/{current.copies}장)
                  </div>
                )}
                {next?.title && (
                  <div className="truncate text-slate-400">
                    다음: {next.title}{waiting.length > 2 ? ` 외 ${waiting.length - 2}가지` : ''}
                  </div>
                )}
                {spool.stopped && !busy && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      onClick={() => handlePrint({ resume: true })}
                      disabled={support !== 'ok'}
                      className="px-3 py-1.5 rounded-lg bg-white border border-emerald-600 text-emerald-700 font-medium hover:bg-emerald-50 disabled:opacity-40"
                    >
                      남은 {total - sent}장 이어서 인쇄
                    </button>
                    <button onClick={dropSpool} className="px-3 py-1.5 rounded-lg text-slate-500 hover:bg-slate-100">
                      대기열 비우기
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* 진행 표시 */}
        {busy && (
          <div className="px-5 pb-2">
            <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
              <div
                className={`h-full bg-emerald-500 transition-all ${phase === 'sending' ? '' : 'animate-pulse'}`}
                style={{ width: `${phase === 'sending' ? Math.round(progress * 100) : 100}%` }}
              />
            </div>
          </div>
        )}

        <div className="px-5 pb-5 pt-1 flex items-center justify-between gap-2">
          <button
            onClick={handleSaveImage}
            disabled={!label || busy}
            className="px-2 py-2 text-xs text-slate-500 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
          >
            이미지 저장
          </button>
          <div className="flex items-center gap-2">
            {busy ? (
              <>
                <span className="text-xs text-slate-500 whitespace-nowrap">{phaseText}</span>
                <button
                  onClick={() => abortRef.current?.abort(new DOMException('취소', 'AbortError'))}
                  className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  취소
                </button>
              </>
            ) : (
              <>
                {onClose && (
                  <button onClick={onClose} className="px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap">
                    닫기
                  </button>
                )}
                <button
                  onClick={() => handlePrint()}
                  disabled={!canPrint || support !== 'ok'}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
                >
                  {deviceName ? '인쇄' : '연결 후 인쇄'}{batch && queueSheets > 0 ? ` (${queueSheets}장)` : ''}
                </button>
              </>
            )}
          </div>
        </div>
    </>
  );
}
