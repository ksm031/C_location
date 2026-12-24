import { useState, useCallback, useEffect, useMemo } from 'react';
import PrintPanel from './PrintPanel';
import { renderBarcodeLabel } from '../lib/label/renderBarcodeLabel';
import { BARCODE_TYPES, DEFAULT_BARCODE_TYPE, barcodeModules } from '../lib/label/barcodeSymbol';
import { labelListFromText, labelListTotals, normalizeLabelQty, MAX_LABEL_QTY } from '../lib/label/labelList';
import { parseBulkLines, addBulkItems, MAX_BULK_ITEMS } from '../lib/label/bulkList';

const TYPE_KEY = 'ps_barcode_type';
const MODE_KEY = 'ps_barcode_mode';
const MAX_COPIES = 50;

/** 탭 안의 탭: 값을 하나씩 직접 넣기 / 바코드 여러 개를 줄마다 넣기 / 인트라넷 페이지를 붙여넣어 목록으로 뽑기 */
const MODES = [
  { id: 'single', label: '직접 입력' },
  { id: 'bulk',   label: '여러 개 입력' },
  { id: 'list',   label: '목록 붙여넣기' },
];
const loadMode = () => {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    if (MODES.some(m => m.id === saved)) return saved;
  } catch { /* 기본값으로 */ }
  return 'single';
};

const loadType = () => {
  try {
    const saved = localStorage.getItem(TYPE_KEY);
    if (BARCODE_TYPES.some(t => t.id === saved)) return saved;
  } catch { /* 기본값으로 */ }
  return DEFAULT_BARCODE_TYPE;
};

const inputClass = 'w-full border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-emerald-500';

/** 목록 한 줄의 장수: − [숫자] + (0 = 건너뜀). 줄을 누르면 미리보기가 바뀌므로 여기서 누른 것은 줄로 넘기지 않는다 */
function QtyStepper({ code, value, onChange, onStep, onFocus }) {
  const qty = normalizeLabelQty(value);
  return (
    <div className="flex items-center gap-1 flex-shrink-0" onClick={e => e.stopPropagation()}>
      <button type="button" onClick={() => onStep(-1)} aria-label={`${code} 장수 줄이기`} className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50">−</button>
      <input
        type="number"
        inputMode="numeric"
        min="0"
        max={MAX_LABEL_QTY}
        value={value}
        onChange={e => onChange(e.target.value === '' ? '' : normalizeLabelQty(e.target.value))}
        onBlur={() => onChange(qty)}
        onFocus={onFocus}
        aria-label={`${code} 장수`}
        className="w-12 h-8 border border-slate-200 rounded-lg text-center text-sm outline-none focus:border-emerald-500 bg-white"
      />
      <button type="button" onClick={() => onStep(1)} aria-label={`${code} 장수 늘리기`} className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50">+</button>
    </div>
  );
}

/**
 * 바코드 인쇄 탭 — 바코드 스티커를 뽑는다 (50×30mm 스티커 용지 전용).
 *
 *   직접 입력      값을 하나씩 넣는다
 *   여러 개 입력   바코드를 한 줄에 하나씩 넣어 목록을 만든다 (뒤에 숫자를 적으면 장수). 줄마다 상품명 · 설명 · 장수를 고칠 수 있다
 *   목록 붙여넣기  인트라넷 페이지(진열작업 오류보고 상세 · 입고 토트 상세)를 붙여넣으면
 *                  상품 목록을 만들어 한 번에 뽑는다. 상품마다 장수를 바꿀 수 있다 (0 = 건너뜀)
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

  // ── 목록 붙여넣기 ──
  const [mode, setMode] = useState(loadMode);
  const [list, setList] = useState(null);          // { title, sources } — 붙여넣은 페이지에서 읽은 것
  const [sourceId, setSourceId] = useState(null);  // 그중 어느 목록을 뽑을지
  const [items, setItems] = useState([]);          // 고른 목록의 상품들 { barcode, name, qty, pageQty }
  const [selected, setSelected] = useState(null);  // 미리보기로 보는 상품의 바코드
  const [showName, setShowName] = useState(true);
  const [pasteError, setPasteError] = useState(null);

  // ── 여러 개 입력 ──
  const [bulkText, setBulkText] = useState('');          // 아직 목록에 넣지 않은 글
  const [bulkItems, setBulkItems] = useState([]);        // { barcode, name, description, qty }
  const [bulkSelected, setBulkSelected] = useState(null);
  const [bulkNote, setBulkNote] = useState(null);        // 방금 넣은 결과 (몇 개 추가 · 겹침 · 못 넣음)

  useEffect(() => {
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* 저장 못 해도 쓸 수 있다 */ }
  }, [mode]);

  const bulkPending = useMemo(() => parseBulkLines(bulkText).length, [bulkText]);
  const addBulk = () => {
    if (bulkPending === 0) return;
    const { items: next, added, repeated, dropped, capped } = addBulkItems(bulkItems, bulkText);
    setBulkItems(next);
    setBulkText('');
    setBulkSelected(sel => sel ?? next[0]?.barcode ?? null);
    const parts = [`${added}가지를 넣었습니다.`];
    if (repeated > 0) parts.push(`이미 있는 바코드 ${repeated}번은 줄을 늘리지 않고 장수를 더했습니다.`);
    if (capped > 0) parts.push(`한 가지에 ${MAX_LABEL_QTY}장까지라 ${capped}가지는 ${MAX_LABEL_QTY}장으로 줄였습니다.`);
    if (dropped > 0) parts.push(`목록은 ${MAX_BULK_ITEMS}가지까지라 ${dropped}줄은 넣지 못했습니다.`);
    setBulkNote(repeated > 0 || dropped > 0 || capped > 0 ? parts.join(' ') : null);
  };
  const patchBulk = (code, patch) => setBulkItems(prev => prev.map(i => (i.barcode === code ? { ...i, ...patch } : i)));
  const stepBulkQty = (code, delta) => setBulkItems(prev => prev.map(i => (
    i.barcode === code ? { ...i, qty: normalizeLabelQty((Number(i.qty) || 0) + delta) } : i
  )));
  const removeBulk = (code) => setBulkItems(prev => prev.filter(i => i.barcode !== code));
  const clearBulk = () => { setBulkItems([]); setBulkSelected(null); setBulkNote(null); };
  const bulkTotals = labelListTotals(bulkItems);
  const bulkCurrent = bulkItems.find(i => i.barcode === bulkSelected) ?? bulkItems[0] ?? null;

  const pickSource = useCallback((source) => {
    setSourceId(source?.id ?? null);
    setItems((source?.items ?? []).map(i => ({ ...i, pageQty: i.qty })));
    setSelected(source?.items[0]?.barcode ?? null);
  }, []);

  /** 붙여넣은 글을 읽어 목록을 만든다. 못 읽으면 지금 목록은 그대로 둔다 */
  const loadText = useCallback((text) => {
    if (!String(text ?? '').trim()) return;
    const parsed = labelListFromText(text);
    if (parsed.error) { setPasteError(parsed.error); return; }
    setPasteError(null);
    setList(parsed);
    pickSource(parsed.sources[0]);
  }, [pickSource]);

  const clearList = () => { setList(null); setItems([]); setSourceId(null); setSelected(null); setPasteError(null); };

  // 목록 화면에서는 어디서 Ctrl+V 를 해도 받는다 (다른 입력 칸에 붙여넣는 중이면 건드리지 않는다)
  useEffect(() => {
    if (mode !== 'list') return undefined;
    const onPaste = (e) => {
      if (e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const text = e.clipboardData?.getData('text/plain');
      if (!text) return;
      e.preventDefault();
      loadText(text);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [mode, loadText]);

  const readClipboard = async () => {
    try {
      loadText(await navigator.clipboard.readText());
    } catch {
      setPasteError('클립보드를 읽지 못했습니다. 아래 칸을 누르고 Ctrl+V 로 붙여넣어 주세요.');
    }
  };

  const setQty = (code, qty) => setItems(prev => prev.map(i => (i.barcode === code ? { ...i, qty } : i)));
  const stepQty = (code, delta) => setItems(prev => prev.map(i => (
    i.barcode === code ? { ...i, qty: normalizeLabelQty((Number(i.qty) || 0) + delta) } : i
  )));
  const totals = labelListTotals(items);
  const current = items.find(i => i.barcode === selected) ?? items[0] ?? null;

  // 바코드 종류는 보통 한 가지만 쓰므로 기억해 둔다
  useEffect(() => {
    try { localStorage.setItem(TYPE_KEY, type); } catch { /* 저장 못 해도 인쇄는 된다 */ }
  }, [type]);

  const render = useCallback(
    (widthDots, pageDots, pageTopDots, dotsPerMm) => renderBarcodeLabel({ name, barcode, type, description }, { widthDots, pageDots, pageTopDots, dotsPerMm }),
    [name, barcode, type, description],
  );

  // 목록: 미리보기는 고른 상품 하나, 인쇄는 목록 전체
  const currentCode = current?.barcode ?? '';
  const currentName = current?.name ?? '';
  const renderCurrent = useCallback(
    (widthDots, pageDots, pageTopDots, dotsPerMm) => renderBarcodeLabel(
      { name: showName ? currentName : '', barcode: currentCode, type },
      { widthDots, pageDots, pageTopDots, dotsPerMm },
    ),
    [currentCode, currentName, showName, type],
  );
  const jobs = useMemo(() => items.map(i => ({
    key: i.barcode,
    title: i.name || i.barcode,
    copies: normalizeLabelQty(i.qty),
    render: (widthDots, pageDots, pageTopDots, dotsPerMm) => renderBarcodeLabel(
      { name: showName ? i.name : '', barcode: i.barcode, type },
      { widthDots, pageDots, pageTopDots, dotsPerMm },
    ),
  })), [items, showName, type]);

  // 여러 개 입력: 미리보기는 고른 줄 하나, 인쇄는 목록 전체
  const bulkCode = bulkCurrent?.barcode ?? '';
  const bulkName = bulkCurrent?.name ?? '';
  const bulkDescription = bulkCurrent?.description ?? '';
  const renderBulkCurrent = useCallback(
    (widthDots, pageDots, pageTopDots, dotsPerMm) => renderBarcodeLabel(
      { name: bulkName, barcode: bulkCode, type, description: bulkDescription },
      { widthDots, pageDots, pageTopDots, dotsPerMm },
    ),
    [bulkCode, bulkName, bulkDescription, type],
  );
  const bulkJobs = useMemo(() => bulkItems.map(i => ({
    key: i.barcode,
    title: i.name || i.barcode,
    copies: normalizeLabelQty(i.qty),
    render: (widthDots, pageDots, pageTopDots, dotsPerMm) => renderBarcodeLabel(
      { name: i.name, barcode: i.barcode, type, description: i.description },
      { widthDots, pageDots, pageTopDots, dotsPerMm },
    ),
  })), [bulkItems, type]);

  const stepCopies = (delta) => setCopies(c => Math.max(1, Math.min(MAX_COPIES, (Number(c) || 1) + delta)));
  const filled = Boolean(barcode || name || description);
  const clearAll = () => { setBarcode(''); setName(''); setDescription(''); setCopies(1); };

  const typePicker = (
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
  );

  const modeTabs = (
    <div className="flex border-b border-slate-200 -mt-1 overflow-x-auto" role="tablist" aria-label="바코드 인쇄 방법">
      {MODES.map(m => (
        <button
          key={m.id}
          type="button"
          role="tab"
          aria-selected={mode === m.id}
          onClick={() => setMode(m.id)}
          className={`px-3 sm:px-4 py-2 text-sm whitespace-nowrap -mb-px border-b-2 transition-colors ${
            mode === m.id ? 'border-emerald-600 text-emerald-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );

  const pasteBox = (
    <textarea
      value=""
      // 휴대폰의 길게 눌러 붙여넣기는 여기로 온다. 손으로 친 몇 글자는 페이지가 아니므로 넘긴다
      onChange={e => { if (e.target.value.length >= 30) loadText(e.target.value); }}
      onPaste={e => {
        const text = e.clipboardData?.getData('text/plain');
        if (!text) return;
        e.preventDefault();
        loadText(text);
      }}
      rows={list ? 1 : 4}
      aria-label="페이지 붙여넣기"
      placeholder={list
        ? '다른 페이지를 붙여넣으면 목록이 바뀝니다 (Ctrl+V)'
        : '인트라넷의 "진열작업 오류보고 상세" 또는 "입고 토트 상세" 페이지에서\n전체 선택(Ctrl+A) → 복사(Ctrl+C) 한 뒤 여기에 붙여넣으세요 (Ctrl+V)'}
      className={`${inputClass} resize-none placeholder:text-slate-400`}
    />
  );

  const listForm = (
    <div className="space-y-3">
      {pasteBox}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <button type="button" onClick={readClipboard} className="text-blue-600 hover:underline">클립보드에서 붙여넣기</button>
        {list && <button type="button" onClick={clearList} className="text-slate-400 hover:text-slate-600 underline">목록 지우기</button>}
      </div>
      {pasteError && (
        <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{pasteError}</p>
      )}

      {list && (
        <>
          <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
            {list.sources.length > 1 && (
              <label className="block">
                <span className="block text-xs font-medium text-slate-600 mb-1">뽑을 목록</span>
                <select
                  value={sourceId ?? ''}
                  onChange={e => pickSource(list.sources.find(src => src.id === e.target.value))}
                  aria-label="뽑을 목록"
                  className="border border-slate-200 rounded-lg px-2 py-2 text-sm bg-white"
                >
                  {list.sources.map(src => <option key={src.id} value={src.id}>{src.label} ({src.items.length})</option>)}
                </select>
              </label>
            )}
            {typePicker}
            <label className="flex items-center gap-2 text-sm text-slate-700 pb-2">
              <input type="checkbox" checked={showName} onChange={e => setShowName(e.target.checked)} className="accent-emerald-600" />
              <span>상품명도 인쇄</span>
            </label>
          </div>

          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-1.5">
              <span className="text-xs font-medium text-slate-600">
                {list.title ? `${list.title} · ` : ''}{items.length}가지 중 {totals.kinds}가지 · 전체 {totals.sheets}장
              </span>
              <span className="flex gap-3 text-xs">
                <button type="button" onClick={() => setItems(prev => prev.map(i => ({ ...i, qty: i.pageQty })))} className="text-slate-400 hover:text-slate-600 underline">페이지 수량대로</button>
                <button type="button" onClick={() => setItems(prev => prev.map(i => ({ ...i, qty: 1 })))} className="text-slate-400 hover:text-slate-600 underline">모두 1장</button>
                <button type="button" onClick={() => setItems(prev => prev.map(i => ({ ...i, qty: 0 })))} className="text-slate-400 hover:text-slate-600 underline">모두 0장</button>
              </span>
            </div>
            <ul className="rounded-lg border border-slate-200 divide-y divide-slate-100" aria-label="인쇄할 상품 목록">
              {items.map(item => {
                const qty = normalizeLabelQty(item.qty);
                const isCurrent = item.barcode === current?.barcode;
                return (
                  <li
                    key={item.barcode}
                    onClick={() => setSelected(item.barcode)}
                    className={`flex items-center gap-3 px-3 py-2 cursor-pointer ${isCurrent ? 'bg-emerald-50' : 'hover:bg-slate-50'} ${qty === 0 ? 'opacity-45' : ''}`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-slate-800 truncate">{item.name || '(상품명 없음)'}</div>
                      <div className="text-xs text-slate-500 font-mono truncate">{item.barcode}</div>
                    </div>
                    <QtyStepper
                      code={item.barcode}
                      value={item.qty}
                      onChange={v => setQty(item.barcode, v)}
                      onStep={d => stepQty(item.barcode, d)}
                      onFocus={() => setSelected(item.barcode)}
                    />
                  </li>
                );
              })}
            </ul>
            <p className="mt-1.5 text-xs text-slate-400">줄을 누르면 그 상품의 미리보기가 나옵니다. 장수를 0 으로 두면 건너뜁니다.</p>
          </div>
        </>
      )}
    </div>
  );

  const rowInputClass = 'w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:border-emerald-500 bg-white';
  const bulkForm = (
    <div className="space-y-3">
      <div>
        <textarea
          value={bulkText}
          onChange={e => setBulkText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addBulk(); } }}
          rows={bulkItems.length > 0 ? 3 : 8}
          aria-label="바코드 여러 개 입력"
          placeholder={bulkItems.length > 0
            ? '더 넣을 바코드를 한 줄에 하나씩 입력하세요'
            : '바코드를 한 줄에 하나씩 입력하거나 스캔하세요\n바코드 뒤에 한 칸 띄우고 숫자를 적으면 장수가 됩니다 (예: R264130860003 3)\n\n엑셀에서 복사해 붙여넣어도 됩니다\n(칸 순서: 바코드 · 장수 · 상품명 · 설명)'}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          className={`${inputClass} font-mono resize-y placeholder:font-sans placeholder:text-slate-400`}
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
          <button
            type="button"
            onClick={addBulk}
            disabled={bulkPending === 0}
            className="px-3 py-1.5 text-sm rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700 disabled:opacity-40"
          >
            {bulkPending > 0 ? `목록에 넣기 (${bulkPending}줄)` : '목록에 넣기'}
          </button>
          <span className="text-xs text-slate-400">Ctrl+Enter 로도 넣을 수 있습니다</span>
        </div>
      </div>
      {bulkNote && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{bulkNote}</p>
      )}

      {bulkItems.length > 0 && (
        <>
          {typePicker}
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-1.5">
              <span className="text-xs font-medium text-slate-600">
                {bulkItems.length}가지 중 {bulkTotals.kinds}가지 · 전체 {bulkTotals.sheets}장
              </span>
              <span className="flex gap-3 text-xs">
                <button type="button" onClick={() => setBulkItems(prev => prev.map(i => ({ ...i, qty: 1 })))} className="text-slate-400 hover:text-slate-600 underline">모두 1장</button>
                <button type="button" onClick={clearBulk} className="text-slate-400 hover:text-slate-600 underline">목록 지우기</button>
              </span>
            </div>
            <ul className="rounded-lg border border-slate-200 divide-y divide-slate-100" aria-label="인쇄할 바코드 목록">
              {bulkItems.map(item => {
                const qty = normalizeLabelQty(item.qty);
                const isCurrent = item.barcode === bulkCurrent?.barcode;
                const select = () => setBulkSelected(item.barcode);
                // 막대 바코드는 담을 수 없는 글자가 있다 (한글 등) → 인쇄를 누르기 전에 줄에서 알려준다
                const unreadable = type !== 'qr' && !barcodeModules(item.barcode, type);
                return (
                  <li
                    key={item.barcode}
                    onClick={select}
                    className={`px-3 py-2 space-y-1.5 cursor-pointer ${isCurrent ? 'bg-emerald-50' : 'hover:bg-slate-50'} ${qty === 0 ? 'opacity-45' : ''}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex-1 min-w-0 text-sm text-slate-800 font-mono truncate">{item.barcode}</span>
                      <QtyStepper
                        code={item.barcode}
                        value={item.qty}
                        onChange={v => patchBulk(item.barcode, { qty: v })}
                        onStep={d => stepBulkQty(item.barcode, d)}
                        onFocus={select}
                      />
                      <button
                        type="button"
                        onClick={e => { e.stopPropagation(); removeBulk(item.barcode); }}
                        aria-label={`${item.barcode} 목록에서 빼기`}
                        title="목록에서 빼기"
                        className="w-8 h-8 flex-shrink-0 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={item.name}
                        onChange={e => patchBulk(item.barcode, { name: e.target.value })}
                        onFocus={select}
                        placeholder="상품명 (선택)"
                        aria-label={`${item.barcode} 상품명`}
                        autoComplete="off"
                        className={rowInputClass}
                      />
                      <input
                        type="text"
                        value={item.description}
                        onChange={e => patchBulk(item.barcode, { description: e.target.value })}
                        onFocus={select}
                        placeholder="설명 (선택)"
                        aria-label={`${item.barcode} 설명`}
                        autoComplete="off"
                        className={rowInputClass}
                      />
                    </div>
                    {unreadable && (
                      <p className="text-xs text-red-600">이 바코드 종류로는 담을 수 없는 글자가 있습니다. QR 로 바꾸거나 값을 확인해 주세요.</p>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-1.5 text-xs text-slate-400">줄을 누르면 그 바코드의 미리보기가 나옵니다. 장수를 0 으로 두면 건너뜁니다.</p>
          </div>
        </>
      )}
    </div>
  );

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
        {typePicker}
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

  // 목록이 있는 화면은 넓게 (왼쪽 목록 · 오른쪽 미리보기)
  const wide = (mode === 'list' && Boolean(list)) || (mode === 'bulk' && bulkItems.length > 0);

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-white md:bg-slate-100 md:py-4">
      <div className={`flex-1 min-h-0 w-full ${wide ? 'max-w-2xl lg:max-w-5xl' : 'max-w-2xl'} mx-auto flex flex-col bg-white md:rounded-2xl md:shadow-sm md:border md:border-slate-200`}>
        {mode === 'list' ? (
          <PrintPanel
            render={renderCurrent}
            jobs={jobs}
            fileName={`barcode_${currentCode || 'label'}`}
            top={<div className="space-y-3">{modeTabs}{listForm}</div>}
            labelPaper
            context={mode}
            split={!!list}
            emptyText="페이지를 붙여넣으면 상품 목록과 미리보기가 나옵니다"
          />
        ) : mode === 'bulk' ? (
          <PrintPanel
            render={renderBulkCurrent}
            jobs={bulkJobs}
            fileName={`barcode_${bulkCode || 'label'}`}
            top={<div className="space-y-3">{modeTabs}{bulkForm}</div>}
            labelPaper
            context={mode}
            split={bulkItems.length > 0}
            emptyText="바코드를 넣으면 목록과 미리보기가 나옵니다"
          />
        ) : (
          <PrintPanel
            render={render}
            fileName={`barcode_${barcode.trim() || name.trim() || 'label'}`}
            copies={copies}
            top={<div className="space-y-3">{modeTabs}{form}</div>}
            labelPaper
            context={mode}
            emptyText="바코드나 상품명을 입력하면 미리보기가 나옵니다"
          />
        )}
      </div>
    </div>
  );
}
