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

## 그 밖의 라이브러리

- **qrcode-generator** (MIT, Kazuhiko Arase) — 라벨의 QR 생성
- **pako** (MIT / Zlib) — 래스터 압축
