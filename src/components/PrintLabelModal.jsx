import { useState, useMemo, useCallback } from 'react';
import { buildLabelData, MATCH_MARKS, DEFAULT_MATCH_MARK } from '../lib/label/labelData';
import { renderLabel } from '../lib/label/renderLabel';
import { BARCODE_TYPES } from '../lib/label/barcodeSymbol';
import PrintPanel from './PrintPanel';
import LocationPicker from './LocationPicker';

/** 다음에 열 때도 그대로인 선택. 저장된 값이 목록에 없으면 기본값 */
function useSavedChoice(key, choices, fallback) {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      if (choices.some(c => c.id === saved)) return saved;
    } catch { /* 기본값으로 */ }
    return fallback;
  });
  const choose = (id) => {
    setValue(id);
    try { localStorage.setItem(key, id); } catch { /* 저장 못 해도 이번 인쇄에는 쓰인다 */ }
  };
  return [value, choose];
}

// 라벨에서는 QR 이 기본이라 맨 앞에
const SYMBOLS = [...BARCODE_TYPES].sort((a, b) => (b.id === 'qr') - (a.id === 'qr'));

function Choice({ label, value, onChange, choices, children }) {
  return (
    <label className="flex items-center gap-2">
      <span className="flex-shrink-0">{label}</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm bg-white"
      >
        {choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
      {children}
    </label>
  );
}

/**
 * 라벨 인쇄 창 — 상세 화면에서 연 한 건(재고조사 · 진열오류)을 라벨로 뽑는다.
 *   미리보기는 프린터로 나갈 흑백 그림 그대로다 (영수증처럼 아래로 길어진다).
 *   프린터 고르기와 인쇄는 PrintPanel 이 맡는다.
 */
export default function PrintLabelModal({ analysis, checks, onClose }) {
  const [onlyUnchecked, setOnlyUnchecked] = useState(true);
  const [excluded, setExcluded] = useState(() => new Set());   // 이번 인쇄에서만 뺀다 (창을 닫으면 잊는다)
  const [matchMark, setMatchMark] = useSavedChoice('ps_label_match_mark', MATCH_MARKS, DEFAULT_MATCH_MARK);
  const [symbol, setSymbol] = useSavedChoice('ps_label_symbol', SYMBOLS, 'qr');

  const data = useMemo(
    () => buildLabelData(analysis, checks, { onlyUnchecked, excluded }),
    [analysis, checks, onlyUnchecked, excluded],
  );
  const hasChecked = data.totalLocations !== data.uncheckedLocations;
  const nothingLeft = data.excludedLocations > 0 && data.locations.length === 0;
  const render = useCallback(
    (widthDots, _pageDots, _pageTopDots, dotsPerMm) => (nothingLeft ? null : renderLabel(data, { widthDots, dotsPerMm, matchMark, symbol })),
    [data, matchMark, symbol, nothingLeft],
  );

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-3 md:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <h2 className="font-bold text-slate-800">라벨 인쇄</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-lg transition-colors">✕</button>
        </div>
        <PrintPanel
          render={render}
          fileName={`label_${data.products[0]?.barcode ?? 'stock'}`}
          emptyText="로케이션을 모두 뺐습니다. 하나 이상 넣어 주세요"
          onPrinted={onClose}
          onClose={onClose}
          options={
            <>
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
              <Choice label="상품 바코드" value={symbol} onChange={setSymbol} choices={SYMBOLS} />
              <Choice label="상품 있는 칸" value={matchMark} onChange={setMatchMark} choices={MATCH_MARKS}>
                {data.matchedLocations === 0 && <span className="text-xs text-slate-400">이 건은 해당 칸 없음</span>}
              </Choice>
              {data.candidates.length > 0 && (
                <LocationPicker locations={data.candidates} excluded={excluded} onChange={setExcluded} />
              )}
            </>
          }
        />
      </div>
    </div>
  );
}
