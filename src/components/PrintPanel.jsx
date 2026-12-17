import { useState, useEffect, useMemo, useRef } from 'react';
import { paintBitmap, MIN_WIDTH_DOTS } from '../lib/label/renderLabel';
import { isIOS } from '../lib/printer/p50Ble';
import { DOTS_PER_MM, placeOnHead } from '../lib/printer/bitmap';
import { PRINTERS, printerById } from '../lib/printer/printers';
import { notify } from '../lib/toast';

const SETTINGS_KEY = 'ps_print_settings';

/**
 * 저장된 설정: { printer: 'p50', p50: { density, feedMm, widthMm, align }, peripage: { … }, bixolon: { … } }
 * 진하기·뒤 여백·인쇄 폭은 프린터와 용지마다 달라서 프린터별로 따로 둔다.
 *   feedMm  = 인쇄가 끝난 자리(헤드)에서 절취 칼날까지 용지를 더 내보내는 길이
 *   widthMm = 인쇄 폭. 헤드(48mm)보다 좁은 용지를 쓸 때 줄인다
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

/** 브라우저 오류 → 사용자가 할 수 있는 일을 알려주는 문장 */
function explainError(e, link) {
  const serial = link === 'serial';
  if (e?.name === 'AbortError') return '인쇄를 취소했습니다';
  if (e?.name === 'NotFoundError') {
    return serial
      ? '프린터를 선택하지 않았습니다. 목록이 비어 있었다면 순서대로 확인해 주세요.\n'
        + '① 휴대폰 블루투스 설정의 "등록된 기기"에 프린터가 있는지 (없으면 등록, 비밀번호는 보통 0000)\n'
        + '② 휴대폰 설정 → 앱 → Chrome → 권한 → "근처 기기"가 허용인지\n'
        + '③ 둘 다 맞으면 Chrome 을 완전히 종료(최근 앱에서 밀어서 닫기)한 뒤 다시 열기'
      : '프린터를 선택하지 않았습니다. 목록이 비어 있었다면 프린터 전원을 켜고, 그래도 안 보이면 아래 "모든 기기 보기"로 찾아 주세요.';
  }
  if (e?.name === 'SecurityError') {
    return serial
      ? '프린터 연결 권한이 막혀 있습니다. 브라우저의 사이트 설정에서 시리얼 포트를 허용해 주세요.'
      : '블루투스 권한이 막혀 있습니다. 브라우저의 사이트 설정에서 블루투스를 허용해 주세요.';
  }
  if (e?.name === 'NetworkError') return '프린터와 연결하지 못했거나 연결이 끊겼습니다. 전원이 켜져 있는지, 다른 휴대폰이 연결 중이 아닌지 확인한 뒤 다시 시도해 주세요.';
  return e?.message ?? '알 수 없는 오류';
}

/**
 * 인쇄 패널 — 미리보기 + 프린터 고르기 + 블루투스 인쇄 (프린터 종류는 lib/printer/printers.js).
 * 무엇을 찍을지는 모른다: 그림은 render 가 만들어 준다. 라벨 인쇄 창과 바코드 인쇄 탭이 같이 쓴다.
 *
 * 높이가 정해진 세로 flex 상자 안에 넣는다 (본문은 스크롤, 아래 버튼 줄은 고정).
 *
 * @param {(widthDots: number) => object|null} render
 *        인쇄 폭을 받아 { bitmap, lengthMm, warning? } 를 돌려준다. 찍을 내용이 없으면 null,
 *        만들 수 없으면 { error }. 값이 바뀔 때만 새 함수가 오도록 useCallback 으로 감싸서 넘긴다.
 * @param {string}    fileName    "이미지 저장" 파일 이름 (확장자 제외)
 * @param {ReactNode} top         미리보기 위에 놓을 것 (입력 칸 등)
 * @param {ReactNode} options     매수 옆에 놓을 선택 항목
 * @param {number}    copies      매수를 밖에서 정할 때. 주면 여기서는 매수 버튼을 그리지 않는다
 * @param {string}    emptyText   찍을 내용이 없을 때 미리보기 자리에 보일 말
 * @param {function}  onPrinted   인쇄가 끝났을 때
 * @param {function}  onClose     주면 "닫기" 버튼을 그린다
 */
export default function PrintPanel({
  render, fileName = 'label', top = null, options = null, copies: copiesProp,
  emptyText = '인쇄할 내용이 없습니다', onPrinted, onClose,
}) {
  const [settings, setSettings] = useState(loadSettings);
  const [ownCopies, setCopies] = useState(1);
  const copies = Math.max(1, Math.round(Number(copiesProp ?? ownCopies)) || 1);
  const [label, setLabel]     = useState(null);    // { bitmap, lengthMm, warning? }
  const [labelIssue, setLabelIssue] = useState(null); // 라벨을 만들 수 없는 이유
  const [phase, setPhase]     = useState('idle');  // idle | connecting | sending | printing
  const [progress, setProgress] = useState(0);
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

  // 인쇄 폭 (mm → dots). 입력 중에는 빈 값·범위 밖 값이 올 수 있어 여기서 맞춘다.
  const widthDots = Math.max(MIN_WIDTH_DOTS, Math.min(type.headDots, Math.round((Number(cfg.widthMm) || 0) * DOTS_PER_MM) || type.headDots));

  // 미리보기 = 실제로 보낼 비트맵
  useEffect(() => {
    let rendered = null;
    try {
      rendered = render(widthDots);
    } catch (e) {
      console.error('라벨 그리기 오류', e);
      rendered = { error: '라벨을 그리지 못했습니다' };
    }
    const ok = Boolean(rendered?.bitmap);
    setLabel(ok ? rendered : null);
    setLabelIssue(ok ? null : (rendered?.error ?? null));
    if (ok && canvasRef.current) paintBitmap(canvasRef.current, rendered.bitmap);
  }, [render, widthDots]);

  // 창을 닫으면 진행 중인 인쇄를 멈춘다
  useEffect(() => () => abortRef.current?.abort(), []);

  const feedDots  = Math.round(Math.max(0, Number(cfg.feedMm) || 0) * DOTS_PER_MM);
  const totalMm   = label ? Math.round(label.lengthMm + feedDots / DOTS_PER_MM) : 0;
  const estSec    = label && type.rowsPerSecond ? Math.ceil((label.bitmap.heightDots + feedDots) / type.rowsPerSecond) : null;
  const narrow    = widthDots < type.headDots;   // 헤드보다 좁게 찍는 중 → 어느 쪽에 붙일지 고를 수 있다

  const handlePrint = async ({ acceptAll = false, rechoose = false } = {}) => {
    if (!label || busy) return;
    setError(null);
    setWarning(null);
    setProgress(0);
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      // 기기 선택 창은 버튼을 누른 직후에만 뜬다 → 다른 await 보다 먼저
      if (rechoose) printer.forget();
      if (!printer.deviceName) {
        setPhase('connecting');
        await printer.chooseDevice({ acceptAll });
        setDeviceName(printer.deviceName);
      }
      setPhase('connecting');
      // 프린터는 항상 헤드 폭 한 줄을 받는다 → 좁게 그린 라벨은 여백을 붙여 자리를 잡는다
      const { acknowledged } = await printer.print(placeOnHead(label.bitmap, type.headDots, cfg.align), {
        paper: 'continuous',
        density: cfg.density,
        copies,
        feedAfterDots: feedDots,
        signal: abort.signal,
        onProgress: ({ phase: p, sent, total }) => {
          setPhase(p === 'transfer' ? 'sending' : 'printing');
          setProgress(total > 0 ? sent / total : 0);
        },
      });
      if (acknowledged) {
        notify(type.doneText, 'info');
        onPrinted?.();
        return;
      }
      setWarning('프린터가 완료 신호를 보내지 않았습니다. 라벨이 끝까지 나왔는지 확인해 주세요. 흐리거나 중간에 끊겼다면 배터리를 먼저 확인하세요.');
    } catch (e) {
      console.error('인쇄 오류', e);
      setError(explainError(e, type.link));
    } finally {
      abortRef.current = null;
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
    sending:    `보내는 중 ${Math.round(progress * 100)}%`,
    printing:   '인쇄하는 중...',
  }[phase];

  return (
    <>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {top}

          {/* 미리보기 — 길면 아래로 민다. 1mm = 5px (실제보다 조금 크게) */}
          <div className="space-y-1.5">
            <div className="max-h-[46vh] overflow-y-auto rounded-lg border border-slate-200 bg-slate-100 p-3">
              <canvas
                ref={canvasRef}
                className={`mx-auto bg-white shadow-sm ${label ? 'block' : 'hidden'}`}
                style={{ width: (widthDots / DOTS_PER_MM) * 5, height: 'auto' }}
              />
              {!label && (
                <p className={`py-6 text-center text-xs ${labelIssue ? 'text-red-600' : 'text-slate-400'}`}>
                  {labelIssue ?? emptyText}
                </p>
              )}
            </div>
            {label && (
              <p className="text-xs text-slate-400">
                {`폭 ${Math.round(widthDots / DOTS_PER_MM)}mm × 길이 ${totalMm}mm (뒤 여백 포함)${estSec != null ? ` · 약 ${estSec}초` : ''}${copies > 1 ? ` × ${copies}장` : ''}`}
              </p>
            )}
            {label?.warning && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{label.warning}</p>
            )}
          </div>

          {/* 인쇄 내용 */}
          {(options || copiesProp == null) && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-700">
              {options}
              {copiesProp == null && (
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
                    max={type.headDots / DOTS_PER_MM}
                    value={cfg.widthMm}
                    onChange={e => update({ widthMm: e.target.value === '' ? '' : Number(e.target.value) || 0 })}
                    onBlur={() => update({ widthMm: Math.round(widthDots / DOTS_PER_MM) })}
                    className="w-20 border border-slate-200 rounded-lg px-2 py-1 text-center"
                  />
                </label>
                {narrow && (
                  <select
                    value={cfg.align}
                    onChange={e => update({ align: e.target.value })}
                    aria-label="좁은 용지의 위치"
                    className="border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white"
                  >
                    {Object.entries(ALIGN_LABEL).map(([v, l]) => <option key={v} value={v}>{l}에 맞춤</option>)}
                  </select>
                )}
                <span className="text-xs text-slate-400">
                  {MIN_WIDTH_DOTS / DOTS_PER_MM}~{type.headDots / DOTS_PER_MM}mm · 용지가 좁아 양옆이 잘리면 줄이세요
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
              <label className="flex items-center gap-3">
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
              </label>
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

          {/* Bixolon: 처음 한 번은 휴대폰 설정에서 등록해야 목록에 뜬다 */}
          {support === 'ok' && type.link === 'serial' && !deviceName && (
            <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              처음 쓸 때는 휴대폰의 블루투스 설정에서 프린터를 먼저 등록(페어링)해 주세요. 그 뒤 "연결 후 인쇄"를 누르면 목록에 나옵니다. Chrome 이 "근처 기기" 권한을 물으면 허용해 주세요.
            </p>
          )}

          {/* 이 브라우저에서 블루투스 인쇄가 안 될 때 */}
          {support !== 'ok' && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 space-y-1">
              {support === 'insecure' ? (
                <p>블루투스 인쇄는 https 주소에서만 됩니다.</p>
              ) : type.link === 'serial' ? (
                isIOS() ? (
                  <>
                    <p className="font-medium">아이폰에서는 {type.label} 로 인쇄할 수 없습니다.</p>
                    <p>이 프린터의 블루투스(클래식)는 아이폰 브라우저에서 쓸 수 없습니다. 안드로이드 휴대폰의 크롬에서 열거나, 아래 "이미지 저장"으로 내보내 주세요.</p>
                  </>
                ) : (
                  <p>이 브라우저는 {type.label} 인쇄를 지원하지 않습니다. 안드로이드 크롬(138 이상)이나 PC 크롬에서 열어 주세요. 크롬이 오래됐다면 업데이트가 필요합니다.</p>
                )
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
                  {type.link === 'serial' ? 'USB 포함 모든 포트 보기' : '모든 기기 보기'}
                </button>
              )}
            </div>
          )}
        </div>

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
                  disabled={!label || support !== 'ok'}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
                >
                  {deviceName ? '인쇄' : '연결 후 인쇄'}
                </button>
              </>
            )}
          </div>
        </div>
    </>
  );
}
