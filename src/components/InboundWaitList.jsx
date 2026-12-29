import { purchaseOrderUrl } from '../lib/purchaseOrder';
import { cardDate } from '../lib/utils';

/** 쌓아 둔 입고 대기 목록. 비우기 전까지 남는다 */
export default function InboundWaitList({ entries, error, onRetry, onPrint, onRemove, onClear }) {
  if (error) {
    return (
      <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
        입고 대기 목록을 불러오지 못했습니다. <button onClick={onRetry} className="underline font-medium">다시 시도</button>
      </p>
    );
  }
  if (!entries) return <p className="text-xs text-slate-400">목록 불러오는 중...</p>;

  return (
    <section aria-label="입고 대기 목록">
      <div className="flex items-baseline justify-between mb-1.5">
        <h2 className="text-sm font-bold text-slate-700">입고 대기 목록 {entries.length}건</h2>
        {entries.length > 0 && (
          <button onClick={onClear} className="text-xs text-slate-400 hover:text-red-500 underline">전체 비우기</button>
        )}
      </div>
      {entries.length === 0 && <p className="text-xs text-slate-400 py-4 text-center">아직 넣은 건이 없습니다.</p>}
      <ul className="space-y-2">
        {entries.map(e => (
          <li key={e.key} className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-start gap-2">
              <div className="flex-1 min-w-0">
                <p className="font-mono font-bold text-slate-800">{e.ext_po_no}</p>
                <p className="text-xs text-slate-500 truncate">{e.vendor} · {cardDate(e.created_at)}</p>
              </div>
              <a
                href={purchaseOrderUrl(e.po_no)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-shrink-0 px-2 py-1 text-xs font-medium text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors"
              >
                발주 열기↗
              </a>
              <button
                onClick={() => onPrint(e)}
                className="flex-shrink-0 px-2 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors"
              >
                🖨 라벨
              </button>
              <button
                onClick={() => onRemove(e)}
                aria-label={`${e.ext_po_no} 삭제`}
                className="flex-shrink-0 text-slate-300 hover:text-red-500 text-lg leading-none w-7 h-7 transition-colors"
              >
                ✕
              </button>
            </div>
            <ul className="mt-2 pt-2 border-t border-slate-100 space-y-1">
              {e.products.map((p, i) => (
                <li key={i} className="flex justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <span className="block font-mono font-bold text-slate-800 break-all">{p.barcode}</span>
                    <span className="block text-xs text-slate-500">{p.name}</span>
                  </span>
                  <span className="font-bold text-slate-800 flex-shrink-0">{p.qty}EA</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
