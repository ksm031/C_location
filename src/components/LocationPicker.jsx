import { useState } from 'react';

/** 같은 존(66-32A10-43-501 → 32A10)끼리 묶는다. 형식 밖의 코드는 그 코드가 곧 묶음 이름 */
function groupByZone(locations) {
  const groups = new Map();
  for (const l of locations) {
    const zone = l.short.split('-')[0];
    if (!groups.has(zone)) groups.set(zone, []);
    groups.get(zone).push(l);
  }
  return [...groups];
}

/**
 * 라벨에 찍을 로케이션 고르기. 처음에는 전부 찍는 상태이고, 눌러서 뺀다.
 * @param {{ code, short, match }[]} locations  고를 수 있는 로케이션 (동선 순)
 * @param {Set<string>} excluded                뺀 로케이션 코드
 */
export default function LocationPicker({ locations, excluded, onChange }) {
  const [open, setOpen] = useState(false);
  const left = locations.filter(l => !excluded.has(l.code)).length;

  const setIncluded = (codes, include) => {
    const next = new Set(excluded);
    for (const code of codes) include ? next.delete(code) : next.add(code);
    onChange(next);
  };
  const all = locations.map(l => l.code);

  return (
    <div className="w-full border border-slate-200 rounded-lg">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <span>로케이션 빼기</span>
        <span className={`text-xs ${left < locations.length ? 'text-amber-700 font-medium' : 'text-slate-400'}`}>
          {left < locations.length ? `${locations.length}곳 중 ${left}곳만 인쇄` : `${locations.length}곳 모두 인쇄`} {open ? '▲' : '▼'}
        </span>
      </button>
      {open && (
        <div className="border-t border-slate-200 p-3 space-y-3">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-slate-500">누르면 빠지고, 다시 누르면 들어갑니다. ●는 찾는 상품이 있는 칸</span>
            <span className="flex-shrink-0 flex gap-3">
              <button type="button" onClick={() => setIncluded(all, true)} className="text-slate-600 underline">전체 넣기</button>
              <button type="button" onClick={() => setIncluded(all, false)} className="text-slate-600 underline">전체 빼기</button>
            </span>
          </div>
          <div className="max-h-64 overflow-y-auto space-y-2.5">
            {groupByZone(locations).map(([zone, list]) => {
              const codes = list.map(l => l.code);
              const anyIn = codes.some(c => !excluded.has(c));
              return (
                <div key={zone}>
                  <div className="flex items-baseline gap-2 mb-1 text-xs">
                    <span className="font-mono font-bold text-slate-700">{zone}</span>
                    {list.length > 1 && (
                      <button type="button" onClick={() => setIncluded(codes, !anyIn)} aria-label={`${zone} ${anyIn ? '모두 빼기' : '모두 넣기'}`} className="text-slate-400 hover:text-slate-600 underline">
                        {anyIn ? '모두 빼기' : '모두 넣기'}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {list.map(l => {
                      const on = !excluded.has(l.code);
                      return (
                        <button
                          key={l.code}
                          type="button"
                          onClick={() => setIncluded([l.code], !on)}
                          aria-pressed={on}
                          aria-label={l.short}
                          className={`px-2.5 py-1.5 rounded-md border font-mono text-xs transition-colors ${on
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                            : 'bg-white border-slate-200 text-slate-400 line-through'}`}
                        >
                          {l.short.slice(zone.length + 1) || l.short}{l.match && ' ●'}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
