import { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react';
import { parsePurchaseOrder, findByBarcode, defaultInboundQty, purchaseOrderUrl } from '../lib/purchaseOrder';
import { listInbound, addInbound, removeInbound } from '../lib/inboundWait';
import { notify } from '../lib/toast';
import InboundWaitList from './InboundWaitList';

// 프린터 코드는 인쇄할 때만 내려받는다
const PrintInboundModal = lazy(() => import('./PrintInboundModal'));

const Barcode = ({ value }) => (
  <span className="block font-mono text-base font-bold text-slate-800 break-all">
    {value.slice(0, -3)}<span className="text-blue-700">{value.slice(-3)}</span>
  </span>
);

const QtyLine = ({ item }) => (
  <span className="text-xs text-slate-400">
    발주 {item.order_qty} · 회송 {item.return_qty} · 입고 {item.received_qty}
  </span>
);

/** 눌러서 담는 상품 한 줄. 이미 담은 상품은 자리를 지킨 채 눌리지 않는다 (목록이 밀려 잘못 누르지 않게) */
const PickRow = ({ item, picked, onPick }) => {
  const remain = defaultInboundQty(item);
  return (
    <li>
      <button
        type="button"
        onClick={() => onPick(item)}
        disabled={picked}
        className="w-full flex items-center gap-3 text-left bg-white border border-slate-200 hover:border-blue-400 disabled:bg-slate-50 disabled:border-slate-200 rounded-lg px-3 py-2 transition-colors"
      >
        <span className="flex-1 min-w-0">
          <Barcode value={item.barcode} />
          <span className="block text-xs text-slate-500">{item.product_name || '(상품명 없음)'}</span>
          <QtyLine item={item} />
        </span>
        <span className={`flex-shrink-0 text-sm font-bold ${picked ? 'text-emerald-600' : remain > 0 ? 'text-slate-800' : 'text-slate-300'}`}>
          {picked ? '✓ 담음' : `${remain}EA`}
        </span>
      </button>
    </li>
  );
};

/**
 * 입고 대기 — 발주 내역 상세를 붙여넣고, 입고 잡을 상품과 수량을 골라 대기 목록에 쌓는다.
 * 라벨은 목록의 건마다 뽑는다.
 */
export default function InboundWaitPage({ user, active }) {
  const [text, setText]             = useState('');
  const [data, setData]             = useState(null);   // { po, items, missing }
  const [parseError, setParseError] = useState(false);
  const [query, setQuery]           = useState('');
  const [candidates, setCandidates] = useState([]);     // 뒷자리가 겹칠 때 고를 후보
  const [note, setNote]             = useState(null);
  const [picked, setPicked]         = useState([]);     // [{ key, qty: string }]
  const [printData, setPrintData]   = useState(null);   // 라벨에 찍을 내용 (열려 있을 때만)
  const [entries, setEntries]       = useState(null);   // 쌓아 둔 목록 (null = 아직 못 불러옴)
  const [listError, setListError]   = useState(false);
  const [saving, setSaving]         = useState(false);
  const [showDone, setShowDone]     = useState(false);  // 남은 수량이 없는 상품도 나열할지
  const queryRef = useRef(null);

  const refresh = useCallback(async () => {
    try {
      setEntries(await listInbound(user.nickname));
      setListError(false);
    } catch (e) {
      console.error('입고 대기 목록 조회 실패:', e);
      setListError(true);
    }
  }, [user.nickname]);

  // 탭을 열 때마다 새로 읽는다 (다른 기기에서 넣고 뺀 것 반영)
  useEffect(() => { if (active) refresh(); }, [active, refresh]);

  const print = (e) => setPrintData({
    poNo: e.ext_po_no,
    products: e.products,
  });

  const save = async (entry, andPrint) => {
    setSaving(true);
    try {
      const saved = await addInbound(user.nickname, entry);
      setEntries(prev => [saved, ...(prev ?? [])]);
      reset();
      notify('입고 대기 목록에 넣었습니다', 'info');
      if (andPrint) print(saved);
      refresh();
    } catch (e) {
      console.error('입고 대기 저장 실패:', e);
      notify('저장 실패 — 고른 내용은 그대로 있습니다. 다시 눌러 주세요');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (targets, question) => {
    if (!window.confirm(question)) return;
    const keys = targets.map(t => t.key);
    try {
      await removeInbound(keys);
      setEntries(prev => prev.filter(x => !keys.includes(x.key)));
    } catch (e) {
      console.error('입고 대기 삭제 실패:', e);
      notify('삭제 실패 — 다시 시도해 주세요');
    }
  };

  // 어느 단계에서든 아래에 붙는다
  const footer = (
    <>
      <InboundWaitList
        entries={entries}
        error={listError}
        onRetry={refresh}
        onPrint={print}
        onRemove={e => remove([e], `${e.ext_po_no} 을 목록에서 뺄까요?`)}
        onClear={() => remove(entries, `입고 대기 ${entries.length}건을 모두 비울까요?\n되돌릴 수 없습니다.`)}
      />
      {printData && (
        <Suspense fallback={null}>
          <PrintInboundModal data={printData} onClose={() => setPrintData(null)} />
        </Suspense>
      )}
    </>
  );

  const load = (raw) => {
    const result = parsePurchaseOrder(raw);
    if (result.items.length === 0) { setParseError(true); return; }
    setParseError(false);
    setData(result);
  };

  const reset = () => {
    setText(''); setData(null); setParseError(false);
    setQuery(''); setCandidates([]); setNote(null); setPicked([]); setShowDone(false);
  };

  const add = (item) => {
    setPicked(prev => prev.some(p => p.key === item.key)
      ? prev
      : [...prev, { key: item.key, qty: String(defaultInboundQty(item)) }]);
    setQuery(''); setCandidates([]); setNote(null);
  };

  const search = (raw) => {
    const q = raw.trim();
    if (!q) return;
    const hits = findByBarcode(data.items, q);
    setCandidates([]);
    if (hits.length === 0) {
      setNote(q.length < 3 ? '뒷자리는 3글자 이상 입력하세요' : `'${q}' 상품이 이 발주에 없습니다`);
    } else if (hits.length > 1) {
      setNote(null);
      setCandidates(hits);
    } else if (picked.some(p => p.key === hits[0].key)) {
      setQuery('');
      setNote('이미 고른 상품입니다');
    } else {
      add(hits[0]);
      queryRef.current?.focus();   // 이어서 다음 바코드를 넣게. (목록을 눌러 담을 때는 휴대폰 자판이 뜨므로 하지 않는다)
    }
  };

  if (!data) {
    return (
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="max-w-2xl mx-auto space-y-3">
          <p className="text-sm text-slate-600">
            인트라넷 <strong>발주 내역 상세</strong> 화면을 Ctrl+A → Ctrl+C 한 뒤 붙여넣으세요.
          </p>
          <textarea
            value={text}
            onChange={e => { setText(e.target.value); setParseError(false); }}
            onPaste={e => {
              // 빈 칸에 붙여넣으면 버튼을 누르지 않아도 바로 정리한다
              const pasted = e.clipboardData.getData('text/plain');
              if (!text.trim() && pasted.trim()) { e.preventDefault(); setText(pasted); load(pasted); }
            }}
            aria-label="발주 내역 상세 붙여넣기"
            placeholder="여기에 Ctrl+V"
            className="w-full min-h-[260px] border border-slate-200 rounded-xl p-4 text-sm font-mono resize-y bg-white
                       focus:outline-none focus:ring-2 focus:ring-blue-400"
          />
          {parseError && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              상품 정보를 찾지 못했습니다. '발주 내역 상세' 화면 전체를 복사했는지 확인하세요.
            </p>
          )}
          <div className="flex justify-end">
            <button
              onClick={() => load(text)}
              disabled={!text.trim()}
              className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors"
            >
              정리하기
            </button>
          </div>
          {footer}
        </div>
      </div>
    );
  }

  const { po, items, missing } = data;
  const itemOf = new Map(items.map(i => [i.key, i]));
  // 0개로 둔 상품은 목록과 라벨에서 뺀다
  const printable = picked
    .map(p => ({ item: itemOf.get(p.key), qty: parseInt(p.qty, 10) || 0 }))
    .filter(p => p.qty > 0)
    .map(p => ({ name: p.item.product_name, barcode: p.item.barcode, qty: p.qty }));
  const entry = po && { po_no: po.po_no, ext_po_no: po.ext_po_no, vendor: po.vendor, products: printable };
  const canSave = Boolean(po) && printable.length > 0 && !saving;
  const already = po && (entries ?? []).some(e => e.po_no === po.po_no);
  const isPicked = (item) => picked.some(p => p.key === item.key);
  const available = items.filter(i => defaultInboundQty(i) > 0);
  const doneCount = items.length - available.length;
  const total = picked.reduce((s, p) => s + (parseInt(p.qty, 10) || 0), 0);

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      <div className="max-w-2xl mx-auto space-y-4">
        {/* 발주 요약 */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-bold text-slate-800 truncate">{po?.vendor ?? '발주 정보 없음'}</p>
            {po && (
              <p className="text-xs text-slate-500 mt-0.5">
                발주번호 <span className="font-mono">{po.po_no}</span> · 외부 <span className="font-mono">{po.ext_po_no}</span> · {po.status} · 입고예정 {po.expected_on}
              </p>
            )}
            <p className="text-xs text-slate-500 mt-0.5">
              상품 {items.length}종{po && ` · 발주 ${po.order_qty} · 회송 ${po.return_qty} · 입고 ${po.received_qty}`}
            </p>
          </div>
          <div className="flex-shrink-0 flex flex-col items-end gap-2">
            {po && (
              <a
                href={purchaseOrderUrl(po.po_no)}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2 py-1 text-xs font-medium text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors"
              >
                발주 열기↗
              </a>
            )}
            <button onClick={reset} className="text-xs text-slate-500 hover:text-slate-700 underline">
              새로 붙여넣기
            </button>
          </div>
        </div>
        {already && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            이 발주는 이미 입고 대기 목록에 있습니다. 또 넣으면 따로 한 건 더 쌓입니다.
          </p>
        )}
        {missing > 0 && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            발주에는 {po.sku_count}종인데 {items.length}종만 읽었습니다. 화면에 상품이 전부 나온 상태에서 복사했는지 확인하세요.
          </p>
        )}

        {/* 상품 찾기 */}
        <form onSubmit={e => { e.preventDefault(); search(query); }} className="space-y-1.5">
          <label htmlFor="inbound-query" className="block text-sm font-medium text-slate-700">
            어떤 상품을 입고 대기시킬까요?
          </label>
          <div className="flex gap-2">
            <input
              id="inbound-query"
              ref={queryRef}
              type="text"
              value={query}
              autoFocus
              autoComplete="off"
              onChange={e => { setQuery(e.target.value); setNote(null); setCandidates([]); }}
              onPaste={e => {
                const pasted = e.clipboardData.getData('text/plain').trim();
                if (!query && pasted) { e.preventDefault(); setQuery(pasted); search(pasted); }
              }}
              placeholder="바코드 전체 또는 뒷자리 3글자"
              className="flex-1 min-w-0 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-mono bg-white
                         focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
            <button
              type="submit"
              disabled={!query.trim()}
              className="px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-medium rounded-xl transition-colors flex-shrink-0"
            >
              찾기
            </button>
          </div>
          {note && <p className="text-xs text-red-600">{note}</p>}
        </form>

        {/* 뒷자리가 겹치는 후보 */}
        {candidates.length > 0 && (
          <div className="border border-blue-200 bg-blue-50/50 rounded-xl p-3">
            <p className="text-xs font-medium text-blue-800 mb-2">일치하는 상품이 {candidates.length}개입니다. 상품을 고르세요.</p>
            <ul className="space-y-1.5" aria-label="상품 후보">
              {candidates.map(c => <PickRow key={c.key} item={c} picked={isPicked(c)} onPick={add} />)}
            </ul>
          </div>
        )}

        {/* 눌러서 담는 목록. 후보를 고르는 중에는 같은 상품이 두 번 보이지 않게 숨긴다 */}
        {candidates.length === 0 && (
          <div>
            <div className="flex items-baseline justify-between gap-3 mb-1.5">
              <p className="text-xs font-medium text-slate-600">
                {available.length > 0 ? `입고할 수 있는 상품 ${available.length}종 — 누르면 담깁니다` : '입고할 수량이 남은 상품이 없습니다'}
              </p>
              {doneCount > 0 && (
                <button type="button" onClick={() => setShowDone(v => !v)} className="flex-shrink-0 text-xs text-slate-500 hover:text-slate-700 underline">
                  {showDone ? '남은 수량 없는 상품 숨기기' : `남은 수량 없는 ${doneCount}종도 보기`}
                </button>
              )}
            </div>
            {(available.length > 0 || showDone) && (
              <ul className="space-y-1.5 max-h-80 overflow-y-auto" aria-label="입고할 수 있는 상품">
                {(showDone ? [...available, ...items.filter(i => defaultInboundQty(i) === 0)] : available)
                  .map(i => <PickRow key={i.key} item={i} picked={isPicked(i)} onPick={add} />)}
              </ul>
            )}
          </div>
        )}

        {/* 고른 상품 + 수량 */}
        {picked.length > 0 && (
          <div>
            <p className="text-xs font-medium text-slate-600 mb-1.5">입고 대기 {picked.length}종 · 총 {total}EA</p>
            <ul className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100" aria-label="입고 대기 상품">
              {picked.map(p => {
                const item = itemOf.get(p.key);
                const remain = defaultInboundQty(item);
                return (
                  <li key={p.key} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex-1 min-w-0">
                      <Barcode value={item.barcode} />
                      <p className="text-xs text-slate-500">{item.product_name || '(상품명 없음)'}</p>
                      <QtyLine item={item} />
                      {(parseInt(p.qty, 10) || 0) > remain && (
                        <p className="text-xs text-amber-700 mt-0.5">남은 수량 {remain}EA보다 많습니다</p>
                      )}
                    </div>
                    <label className="flex items-center gap-1 text-xs text-slate-500 flex-shrink-0">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={p.qty}
                        onChange={e => {
                          const qty = e.target.value.replace(/\D/g, '');
                          setPicked(prev => prev.map(x => (x.key === p.key ? { ...x, qty } : x)));
                        }}
                        onFocus={e => e.target.select()}
                        aria-label={`${item.barcode} 입고 수량`}
                        className="w-20 border border-slate-200 rounded-lg px-2 py-2 text-sm text-center text-slate-800
                                   focus:outline-none focus:ring-2 focus:ring-blue-400"
                      />
                      EA
                    </label>
                    <button
                      onClick={() => setPicked(prev => prev.filter(x => x.key !== p.key))}
                      aria-label={`${item.barcode} 빼기`}
                      className="text-slate-300 hover:text-red-500 text-lg w-8 h-8 flex-shrink-0 transition-colors"
                    >
                      ✕
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
              <span className="text-xs text-slate-500">
                {!po ? '외부 발주번호를 읽지 못해 넣을 수 없습니다'
                  : printable.length === 0 ? '수량을 1개 이상 적으면 넣을 수 있습니다'
                  : printable.length < picked.length ? `0개인 ${picked.length - printable.length}종은 빠집니다` : ''}
              </span>
              <button
                onClick={() => save(entry, false)}
                disabled={!canSave}
                className="px-4 py-2 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 border border-slate-300 text-sm font-medium rounded-lg transition-colors"
              >
                목록에 넣기
              </button>
              <button
                onClick={() => save(entry, true)}
                disabled={!canSave}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors"
              >
                넣고 라벨 인쇄
              </button>
            </div>
          </div>
        )}

        {footer}
      </div>
    </div>
  );
}
