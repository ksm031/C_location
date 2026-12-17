import { useState, useCallback, useEffect } from 'react';
import PrintPanel from './PrintPanel';
import { renderBarcodeLabel } from '../lib/label/renderBarcodeLabel';
import { BARCODE_TYPES, DEFAULT_BARCODE_TYPE } from '../lib/label/barcodeSymbol';

const TYPE_KEY = 'ps_barcode_type';
const MAX_COPIES = 50;

const loadType = () => {
  try {
    const saved = localStorage.getItem(TYPE_KEY);
    if (BARCODE_TYPES.some(t => t.id === saved)) return saved;
  } catch { /* 기본값으로 */ }
  return DEFAULT_BARCODE_TYPE;
};

const inputClass = 'w-full border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-emerald-500';

/**
 * 바코드 인쇄 탭 — 값을 직접 넣어 바코드 스티커를 뽑는다 (50×30mm 스티커 용지 전용).
 *
 *   상품명 / 바코드 / 바코드 값(글자) / 설명   — 가운데 정렬, 비운 칸은 빼고 인쇄
 *   상품명은 두 줄까지, 설명은 한 줄 — 길면 뒤가 잘린다
 *
 * 그리기는 lib/label/renderBarcodeLabel.js, 프린터 고르기와 인쇄는 PrintPanel.
 */
export default function BarcodePrintPage() {
  const [barcode, setBarcode] = useState('');
  const [type, setType] = useState(loadType);
  const [copies, setCopies] = useState(1);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  // 바코드 종류는 보통 한 가지만 쓰므로 기억해 둔다
  useEffect(() => {
    try { localStorage.setItem(TYPE_KEY, type); } catch { /* 저장 못 해도 인쇄는 된다 */ }
  }, [type]);

  const render = useCallback(
    (widthDots, pageDots, pageTopDots) => renderBarcodeLabel({ name, barcode, type, description }, { widthDots, pageDots, pageTopDots }),
    [name, barcode, type, description],
  );

  const stepCopies = (delta) => setCopies(c => Math.max(1, Math.min(MAX_COPIES, (Number(c) || 1) + delta)));
  const filled = Boolean(barcode || name || description);
  const clearAll = () => { setBarcode(''); setName(''); setDescription(''); setCopies(1); };

  const form = (
    <div className="space-y-3">
      <label className="block">
        <span className="block text-xs font-medium text-slate-600 mb-1">바코드</span>
        <input
          type="text"
          value={barcode}
          onChange={e => setBarcode(e.target.value)}
          placeholder="바코드 값을 입력하거나 스캔하세요"
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          className={`${inputClass} font-mono`}
        />
      </label>

      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div>
          <span className="block text-xs font-medium text-slate-600 mb-1">바코드 종류</span>
          <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden" role="group" aria-label="바코드 종류">
            {BARCODE_TYPES.map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setType(t.id)}
                aria-pressed={type === t.id}
                className={`px-3 py-2 text-sm transition-colors border-l border-slate-200 first:border-l-0 ${
                  type === t.id ? 'bg-emerald-600 text-white font-medium' : 'bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="block text-xs font-medium text-slate-600 mb-1">장수</span>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => stepCopies(-1)} aria-label="장수 줄이기" className="w-9 h-9 rounded-lg border border-slate-200 hover:bg-slate-50">−</button>
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max={MAX_COPIES}
              value={copies}
              onChange={e => setCopies(e.target.value === '' ? '' : Math.max(1, Math.min(MAX_COPIES, Math.round(Number(e.target.value)) || 1)))}
              onBlur={() => setCopies(c => Number(c) || 1)}
              aria-label="장수"
              className="w-14 h-9 border border-slate-200 rounded-lg text-center text-sm outline-none focus:border-emerald-500"
            />
            <button type="button" onClick={() => stepCopies(1)} aria-label="장수 늘리기" className="w-9 h-9 rounded-lg border border-slate-200 hover:bg-slate-50">+</button>
          </div>
        </div>
      </div>

      <label className="block">
        <span className="block text-xs font-medium text-slate-600 mb-1">상품명 <span className="font-normal text-slate-400">(선택 · 두 줄까지, 길면 잘림)</span></span>
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="비워 두면 인쇄하지 않습니다"
          autoComplete="off"
          className={inputClass}
        />
      </label>

      <label className="block">
        <span className="block text-xs font-medium text-slate-600 mb-1">설명 <span className="font-normal text-slate-400">(선택 · 한 줄, 길면 잘림)</span></span>
        <input
          type="text"
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="비워 두면 인쇄하지 않습니다"
          autoComplete="off"
          className={inputClass}
        />
      </label>

      {filled && (
        <button type="button" onClick={clearAll} className="text-xs text-slate-400 hover:text-slate-600 underline">
          모두 지우기
        </button>
      )}
    </div>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-white md:bg-slate-100 md:py-4">
      <div className="flex-1 min-h-0 w-full max-w-2xl mx-auto flex flex-col bg-white md:rounded-2xl md:shadow-sm md:border md:border-slate-200">
        <PrintPanel
          render={render}
          fileName={`barcode_${barcode.trim() || name.trim() || 'label'}`}
          copies={copies}
          top={form}
          labelPaper
          emptyText="바코드나 상품명을 입력하면 미리보기가 나옵니다"
        />
      </div>
    </div>
  );
}
