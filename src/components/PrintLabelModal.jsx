import { useState, useEffect, useMemo, useRef } from 'react';
import { buildLabelData } from '../lib/label/labelData';
import { renderLabel, paintBitmap } from '../lib/label/renderLabel';
import { printer, bluetoothSupport, isIOS } from '../lib/printer/p50Ble';
import { DOTS_PER_MM } from '../lib/printer/bitmap';
import {
  DEFAULT_DENSITY, MIN_DENSITY, MAX_DENSITY, PRINT_ROWS_PER_SECOND,
} from '../lib/printer/p50Protocol';
import { notify } from '../lib/toast';

const SETTINGS_KEY = 'ps_print_settings';
/**
 * 뒤 여백 기본값. 인쇄가 끝난 자리(헤드)에서 절취 칼날까지 용지를 더 내보내는 길이.
 * 실물로 맞춰야 하는 값이라 설정에서 바꿀 수 있게 둔다.
 */
const DEFAULT_SETTINGS = { locationCodes: false, density: DEFAULT_DENSITY, feedMm: 12 };

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** 브라우저 오류 → 사용자가 할 수 있는 일을 알려주는 문장 */
function explainError(e) {
  if (e?.name === 'AbortError') return '인쇄를 취소했습니다';
  if (e?.name === 'NotFoundError') {
    return '프린터를 선택하지 않았습니다. 목록이 비어 있었다면 프린터 전원을 켜고, 그래도 안 보이면 아래 "모든 기기 보기"로 찾아 주세요.';
  }
  if (e?.name === 'SecurityError') return '블루투스 권한이 막혀 있습니다. 브라우저의 사이트 설정에서 블루투스를 허용해 주세요.';
  if (e?.name === 'NetworkError') return '프린터와 연결이 끊겼습니다. 전원이 켜져 있는지, 다른 휴대폰이 연결 중이 아닌지 확인한 뒤 다시 시도해 주세요.';
  return e?.message ?? '알 수 없는 오류';
}

/**
 * 라벨 인쇄 — 미리보기 + P50 블루투스 인쇄
 *   미리보기는 프린터로 나갈 흑백 그림 그대로다 (영수증처럼 아래로 길어진다).
 */
export default function PrintLabelModal({ analysis, checks, onClose }) {
  const [settings, setSettings] = useState(loadSettings);
  const [onlyUnchecked, setOnlyUnchecked] = useState(true);
  const [copies, setCopies]   = useState(1);
  const [label, setLabel]     = useState(null);    // { bitmap, lengthMm }
  const [phase, setPhase]     = useState('idle');  // idle | connecting | sending | printing
  const [progress, setProgress] = useState(0);
  const [error, setError]     = useState(null);
  const [warning, setWarning] = useState(null);
  const [deviceName, setDeviceName] = useState(printer.deviceName);
  const canvasRef = useRef(null);
  const abortRef  = useRef(null);

  const support = useMemo(bluetoothSupport, []);
  const busy = phase !== 'idle';

  const update = (patch) => setSettings(prev => {
    const next = { ...prev, ...patch };
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* 저장 못 해도 인쇄는 된다 */ }
    return next;
  });

  const data = useMemo(
    () => buildLabelData(analysis, checks, { onlyUnchecked }),
    [analysis, checks, onlyUnchecked],
  );
  const hasChecked = data.totalLocations !== data.uncheckedLocations;

  // 미리보기 = 실제로 보낼 비트맵
  useEffect(() => {
    try {
      const rendered = renderLabel(data, { locationCodes: settings.locationCodes });
      setLabel(rendered);
      if (canvasRef.current) paintBitmap(canvasRef.current, rendered.bitmap);
    } catch (e) {
      console.error('라벨 그리기 오류', e);
      setLabel(null);
      setError('라벨을 그리지 못했습니다');
    }
  }, [data, settings.locationCodes]);

  // 창을 닫으면 진행 중인 인쇄를 멈춘다
  useEffect(() => () => abortRef.current?.abort(), []);

  const feedDots  = Math.round(Math.max(0, Number(settings.feedMm) || 0) * DOTS_PER_MM);
  const totalMm   = label ? Math.round(label.lengthMm + feedDots / DOTS_PER_MM) : 0;
  const estSec    = label ? Math.ceil((label.bitmap.heightDots + feedDots) / PRINT_ROWS_PER_SECOND) : 0;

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
      const { acknowledged } = await printer.print(label.bitmap, {
        paper: 'continuous',
        density: settings.density,
        copies,
        feedAfterDots: feedDots,
        signal: abort.signal,
        onProgress: ({ phase: p, sent, total }) => {
          setPhase(p === 'transfer' ? 'sending' : 'printing');
          setProgress(total > 0 ? sent / total : 0);
        },
      });
      if (acknowledged) {
        notify('라벨을 인쇄했습니다', 'info');
        onClose();
        return;
      }
      setWarning('프린터가 완료 신호를 보내지 않았습니다. 라벨이 끝까지 나왔는지 확인해 주세요. 흐리거나 중간에 끊겼다면 배터리를 먼저 확인하세요.');
    } catch (e) {
      console.error('인쇄 오류', e);
      setError(explainError(e));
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
    const name = `label_${(data.products[0]?.barcode ?? 'stock').replace(/[^\w-]+/g, '_')}.png`;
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
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-3 md:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <h2 className="font-bold text-slate-800">라벨 인쇄</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-lg transition-colors">✕</button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* 미리보기 — 길면 아래로 민다. 폭 240px = 실제(48mm)보다 조금 크게 */}
          <div className="space-y-1.5">
            <div className="max-h-[46vh] overflow-y-auto rounded-lg border border-slate-200 bg-slate-100 p-3">
              <canvas
                ref={canvasRef}
                className="block mx-auto bg-white shadow-sm"
                style={{ width: 240, height: 'auto' }}
              />
            </div>
            <p className="text-xs text-slate-400">
              {label
                ? `폭 48mm × 길이 ${totalMm}mm (뒤 여백 포함) · 약 ${estSec}초${copies > 1 ? ` × ${copies}장` : ''}`
                : '미리보기를 만드는 중...'}
            </p>
          </div>

          {/* 인쇄 내용 */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-700">
            {hasChecked && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyUnchecked}
                  onChange={e => setOnlyUnchecked(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                미확인 로케이션만
              </label>
            )}
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.locationCodes}
                onChange={e => update({ locationCodes: e.target.checked })}
                className="w-4 h-4 accent-emerald-600"
              />
              로케이션 QR 포함
            </label>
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
          </div>

          {/* 프린터 설정 — 한 번 맞추면 잘 안 건드린다 */}
          <details className="text-sm text-slate-600">
            <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-600 select-none">프린터 설정</summary>
            <div className="mt-3 space-y-3">
              <label className="flex items-center gap-3">
                <span className="w-20 flex-shrink-0 text-xs">진하기 {settings.density}</span>
                <input
                  type="range"
                  min={MIN_DENSITY}
                  max={MAX_DENSITY}
                  value={settings.density}
                  onChange={e => update({ density: Number(e.target.value) })}
                  className="flex-1 accent-emerald-600"
                />
              </label>
              <label className="flex items-center gap-3">
                <span className="w-20 flex-shrink-0 text-xs">뒤 여백(mm)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="60"
                  value={settings.feedMm}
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

          {/* 이 브라우저에서 블루투스 인쇄가 안 될 때 */}
          {support !== 'ok' && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 space-y-1">
              {support === 'insecure' ? (
                <p>블루투스 인쇄는 https 주소에서만 됩니다.</p>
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
              <p>{error}</p>
              {support === 'ok' && !busy && (
                <button onClick={() => handlePrint({ acceptAll: true, rechoose: true })} className="underline font-medium">
                  모든 기기 보기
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
                <button onClick={onClose} className="px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap">
                  닫기
                </button>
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
      </div>
    </div>
  );
}
