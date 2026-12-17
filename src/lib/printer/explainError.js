/**
 * 브라우저 오류 → 사용자가 할 수 있는 일을 알려주는 문장.
 * 브라우저가 낸 오류면 끝에 원래 오류 이름과 내용을 붙인다 — 풀어 쓴 문장만으로는
 * "어느 PC 에서는 되고 어느 PC 에서는 안 된다" 같은 일을 멀리서 가려낼 수 없다.
 */
export function explainError(e, link) {
  const text = explainErrorText(e, link);
  // 우리가 만든 오류(name 이 'Error')와 취소는 덧붙일 것이 없다
  if (!e?.name || e.name === 'Error' || e.name === 'AbortError') return text;
  const raw = e.message && e.message !== text ? ` — ${e.message}` : '';
  return `${text}\n(오류 내용: ${e.name}${raw})`;
}

function explainErrorText(e, link) {
  const serial = link === 'serial';
  if (e?.name === 'AbortError') return '인쇄를 취소했습니다';
  if (e?.name === 'NotFoundError') {
    return serial
      ? '프린터를 선택하지 않았습니다. 목록이 비어 있었다면 순서대로 확인해 주세요.\n'
        + '① PC 의 블루투스 설정에 프린터가 등록(페어링)돼 있는지 (없으면 추가, 비밀번호는 보통 0000)\n'
        + '② 프린터 전원이 켜져 있는지\n'
        + '③ 그래도 안 보이면 아래 "모든 포트 보기"에서 프린터의 COM 포트를 골라 주세요'
      : '프린터를 선택하지 않았습니다. 목록이 비어 있었다면 프린터 전원을 켜고, 그래도 안 보이면 아래 "모든 기기 보기"로 찾아 주세요.';
  }
  if (e?.name === 'SecurityError') {
    return serial
      ? '프린터 연결 권한이 막혀 있습니다. 브라우저의 사이트 설정에서 시리얼 포트를 허용해 주세요.'
      : '블루투스 권한이 막혀 있습니다. 브라우저의 사이트 설정에서 블루투스를 허용해 주세요.';
  }
  if (e?.name === 'NetworkError') {
    return serial
      ? '프린터와 연결하지 못했거나 연결이 끊겼습니다. 전원이 켜져 있는지, 다른 기기나 프로그램이 이 프린터를 쓰고 있지 않은지 확인한 뒤 다시 시도해 주세요.'
      : '프린터와 연결하지 못했거나 연결이 끊겼습니다. 전원이 켜져 있는지, 다른 휴대폰이 연결 중이 아닌지 확인한 뒤 다시 시도해 주세요.';
  }
  return e?.message ?? '알 수 없는 오류';
}
