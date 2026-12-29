import { useMemo, useState } from 'react';
import { renderInboundLabel } from '../lib/label/renderInboundLabel';
import PrintPanel from './PrintPanel';

/** 입고 대기 라벨 인쇄 창 — 상품 하나에 스티커 한 장. 프린터 고르기와 인쇄는 PrintPanel 이 맡는다 */
export default function PrintInboundModal({ data, onClose }) {
  const [shown, setShown] = useState(0);   // 미리보기로 보는 상품
  const jobs = useMemo(() => data.products.map((p, i) => ({
    key: i,
    title: p.barcode,
    copies: 1,
    render: (widthDots, pageDots, pageTopDots, dotsPerMm) =>
      renderInboundLabel({ poNo: data.poNo, barcode: p.barcode, name: p.name, qty: p.qty }, { widthDots, pageDots, pageTopDots, dotsPerMm }),
  })), [data]);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-3 md:p-4">
      <div role="dialog" aria-label="입고 대기 라벨 인쇄" className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <h2 className="font-bold text-slate-800">입고 대기 라벨 인쇄 · {jobs.length}장</h2>
          <button onClick={onClose} aria-label="닫기" className="text-slate-400 hover:text-slate-600 text-lg transition-colors">✕</button>
        </div>
        <PrintPanel
          render={jobs[shown].render}
          jobs={jobs}
          labelPaper
          fileName={`inbound_${data.poNo}_${shown + 1}`}
          onPrinted={onClose}
          onClose={onClose}
          top={jobs.length > 1 && (
            <div className="flex items-center justify-center gap-3 text-sm text-slate-600">
              <button onClick={() => setShown(i => i - 1)} disabled={shown === 0} aria-label="이전 라벨"
                className="px-3 py-1.5 border border-slate-200 rounded-lg disabled:opacity-30">‹</button>
              <span>미리보기 {shown + 1} / {jobs.length}</span>
              <button onClick={() => setShown(i => i + 1)} disabled={shown === jobs.length - 1} aria-label="다음 라벨"
                className="px-3 py-1.5 border border-slate-200 rounded-lg disabled:opacity-30">›</button>
            </div>
          )}
        />
      </div>
    </div>
  );
}
