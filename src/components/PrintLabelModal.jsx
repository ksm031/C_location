import { useState, useMemo, useCallback } from 'react';
import { buildLabelData } from '../lib/label/labelData';
import { renderLabel } from '../lib/label/renderLabel';
import PrintPanel from './PrintPanel';

/**
 * 라벨 인쇄 창 — 상세 화면에서 연 한 건(재고조사 · 진열오류)을 라벨로 뽑는다.
 *   미리보기는 프린터로 나갈 흑백 그림 그대로다 (영수증처럼 아래로 길어진다).
 *   프린터 고르기와 인쇄는 PrintPanel 이 맡는다.
 */
export default function PrintLabelModal({ analysis, checks, onClose }) {
  const [onlyUnchecked, setOnlyUnchecked] = useState(true);

  const data = useMemo(
    () => buildLabelData(analysis, checks, { onlyUnchecked }),
    [analysis, checks, onlyUnchecked],
  );
  const hasChecked = data.totalLocations !== data.uncheckedLocations;
  const render = useCallback((widthDots, _pageDots, _pageTopDots, dotsPerMm) => renderLabel(data, { widthDots, dotsPerMm }), [data]);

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
          onPrinted={onClose}
          onClose={onClose}
          options={hasChecked && (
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
        />
      </div>
    </div>
  );
}
