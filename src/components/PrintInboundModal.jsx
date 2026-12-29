import { useCallback } from 'react';
import { renderInboundLabel } from '../lib/label/renderInboundLabel';
import PrintPanel from './PrintPanel';

/** 입고 대기 라벨 인쇄 창. 프린터 고르기와 인쇄는 PrintPanel 이 맡는다 */
export default function PrintInboundModal({ data, onClose }) {
  const render = useCallback(
    (widthDots, _pageDots, _pageTopDots, dotsPerMm) => renderInboundLabel(data, { widthDots, dotsPerMm }),
    [data],
  );
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-3 md:p-4">
      <div role="dialog" aria-label="입고 대기 라벨 인쇄" className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <h2 className="font-bold text-slate-800">입고 대기 라벨 인쇄</h2>
          <button onClick={onClose} aria-label="닫기" className="text-slate-400 hover:text-slate-600 text-lg transition-colors">✕</button>
        </div>
        <PrintPanel render={render} fileName={`inbound_${data.poNo}`} onPrinted={onClose} onClose={onClose} />
      </div>
    </div>
  );
}
