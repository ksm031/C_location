import qrcode from 'qrcode-generator';

// 값은 UTF-8 바이트로 넣는다 (기본 변환은 ASCII 밖 글자를 깨뜨린다)
qrcode.stringToBytes = (s) => Array.from(new TextEncoder().encode(s));

/**
 * QR 코드 무늬. 행마다 '1'(검정)/'0'(흰색) 문자열, 한 변 = rows.length 모듈.
 * 여백(quiet zone, 4모듈)은 포함하지 않는다. 만들 수 없으면 null.
 *
 * 1차원 바코드(CODE128) 대신 QR 을 쓰는 이유: 로케이션 코드나 영문 섞인 상품 바코드는
 * CODE128 로 헤드 폭 48mm 에 안 들어간다 (66-42C7-62-201 = 최소 52mm).
 * QR 은 같은 값을 2cm 안쪽 정사각형에 담는다.
 *
 * 오류 복원 M(15%): 열전사 인쇄의 작은 빠짐·번짐은 견디고 크기는 과하게 키우지 않는 수준.
 */
export function qrMatrix(value) {
  const text = String(value ?? '');
  if (!text) return null;
  try {
    const qr = qrcode(0, 'M');   // 0 = 값이 들어가는 가장 작은 판
    qr.addData(text, 'Byte');
    qr.make();
    const n = qr.getModuleCount();
    const rows = [];
    for (let r = 0; r < n; r++) {
      let row = '';
      for (let c = 0; c < n; c++) row += qr.isDark(r, c) ? '1' : '0';
      rows.push(row);
    }
    return rows;
  } catch {
    return null;
  }
}

/** QR 둘레에 비워 둬야 하는 여백 (모듈 수) */
export const QR_QUIET_MODULES = 4;
