import { sb } from './supabase';

/**
 * 입고 대기 목록 저장소.
 *
 * 한 건 = app_settings 의 한 행 (key = 'inbound_wait:닉네임:id', value = JSON).
 * 목록 전체를 한 값에 넣지 않는 이유: PC 와 휴대폰에서 동시에 넣고 빼도 서로 덮어쓰지 않게.
 * 비우기 전까지 쌓이고, 매일 오전 8시 초기화(Layout.jsx) 때 다른 데이터와 함께 지워진다.
 */
export const INBOUND_KEY_PREFIX = 'inbound_wait:';
const prefixOf = nickname => `${INBOUND_KEY_PREFIX}${nickname}:`;

const check = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data;
};

/** 최근에 넣은 것이 위로 */
export async function listInbound(nickname) {
  const prefix = prefixOf(nickname);
  const rows = check(await sb.from('app_settings').select('key, value').like('key', `${prefix}%`));
  const list = [];
  for (const row of rows ?? []) {
    if (!row.key.startsWith(prefix)) continue;   // LIKE 의 _ 는 아무 글자나 맞는다
    try { list.push({ ...JSON.parse(row.value), key: row.key }); } catch { /* 깨진 행은 건너뛴다 */ }
  }
  return list.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

/** @param {{ po_no, ext_po_no, vendor, products: { name, barcode, qty }[] }} entry */
export async function addInbound(nickname, entry) {
  const now = new Date();
  const key = `${prefixOf(nickname)}${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
  const value = { ...entry, created_at: now.toISOString() };
  check(await sb.from('app_settings').insert({ key, value: JSON.stringify(value) }));
  return { ...value, key };
}

export async function removeInbound(keys) {
  check(await sb.from('app_settings').delete().in('key', keys));
}
