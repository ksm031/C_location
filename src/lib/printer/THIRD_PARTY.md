# P50 프린터 통신 — 출처

MarkLife P50 / P50S 는 공식 통신 문서가 없다. `p50Protocol.js` · `p50Session.js` 의
GATT UUID, 명령 바이트, 인쇄 순서, 흐름 제어(크레딧) 규칙, zlib 옵션은
아래 프로젝트가 제조사 앱의 블루투스 통신을 캡처해 정리한 문서를 근거로 작성했다.
코드는 이 앱에 필요한 부분(연결 · 연속 용지 인쇄)만 새로 썼다.

- **LabelForge** — https://github.com/Finnfj/labelforge (`docs/PROTOCOL.md`)
  MIT License, Copyright (c) 2026 Marklife P50 Web contributors
- `test/printer.test.js` 의 래스터 골든 값도 같은 저장소의
  `src/printer/dialects/x2/__fixtures__/vendor-goldens.json` 에서 가져왔다
  (제조사 웹 SDK 출력 캡처).

## 검증 상태

| 항목 | 상태 |
|---|---|
| 압축·명령 바이트가 제조사 SDK 출력과 일치 | 테스트로 확인 |
| 가짜 프린터로 화면 → 전송 → 복원 그림에서 QR 판독 | 확인 (개발 중 수동 실행) |
| **실제 인쇄물의 QR 을 현장 스캐너·PDA 가 읽는지** | **미확인** — 2D 판독 지원 기기 필요 |
| P50S 실기기 (LabelForge 측) | 그쪽 문서 기준 확인됨 |
| **일반 P50 실기기** | **미확인** |
| **57mm 연속 용지** (용지 종류 0x10, 절취 위치) | **미확인** — 뒤 여백은 인쇄 창의 프린터 설정에서 조정 |
| 아이폰 Bluefy 브라우저 | **미확인** |

## Bixolon SPP-R200 시리즈

`escpos.js` · `escposSerial.js`. 명령은 제조사가 공개한 Command Manual 의 표준 명령만 쓴다
(`ESC @` 초기화, `GS v 0` 래스터 비트 이미지, `ESC J` 이송). 남의 코드는 가져오지 않았다.

이 프린터의 블루투스는 클래식(SPP)이라 Web Bluetooth 로는 닿지 않고, 크롬의 Web Serial
(블루투스 RFCOMM)로 연결한다. 그래서 **아이폰에서는 쓸 수 없다.**

| 항목 | 상태 |
|---|---|
| 명령 바이트 · 띠 나누기 · 취소 시점 | 테스트로 확인 |
| 가짜 시리얼 포트로 화면 → 전송 → 복원 그림에서 QR 판독 | 확인 (개발 중 수동 실행) |
| **실기기 인쇄** (SPP-R200II / III / IIIplus) | **미확인** |
| **안드로이드 크롬 138+ 에서 페어링된 프린터가 포트 목록에 뜨는지** | **미확인** |
| 뒤 여백(절취 위치) · 헤드 폭 384 dots 가정 | **미확인** — 인쇄 창의 프린터 설정에서 조정 |

## 인쇄 폭

라벨은 설정한 폭(25~48mm)으로 그리고, 보낼 때 헤드 폭(384 dots)에 맞춰 흰 여백을 붙인다.
좁은 용지가 헤드의 어느 쪽에 물리는지는 프린터마다 달라서 왼쪽·가운데·오른쪽을 고르게 했다.
실물 확인 전이라 기본값(가운데)이 맞는지는 **미확인**.

## 그 밖의 라이브러리

- **qrcode-generator** (MIT, Kazuhiko Arase) — 라벨의 QR 생성
- **pako** (MIT / Zlib) — 래스터 압축
