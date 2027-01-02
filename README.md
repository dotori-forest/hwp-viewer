# 한글 문서 보기

웹 주소: <https://dotori-forest.github.io/hwp-viewer/>

아이폰에서 한글 문서(HWP·HWPX)를 **앱 설치 없이** 엽니다. 유료 앱이나 서버 변환 없이 Safari 안에서 바로 그립니다.

- **파일이 밖으로 나가지 않습니다.** 모든 처리가 브라우저 안에서 끝나고, 페이지의 콘텐츠 보안 정책이 다른 주소로의 연결을 막습니다.
- **공유 메뉴에서 엽니다.** 아이폰 단축어가 문서를 클립보드로 넘기고 뷰어를 엽니다. 만드는 방법은 [단축어 안내](https://dotori-forest.github.io/hwp-viewer/guide.html)에 있습니다.
- **파일을 직접 골라도 됩니다.** PC에서는 끌어다 놓을 수도 있습니다.
- **한글과 거의 같은 모양으로 보입니다.** 쪽, 줄바꿈, 표를 한글의 배치대로 그립니다. 빈 여백은 잘라 글을 화면 폭에 맞추고, 두 번 누르면 그 자리를 확대합니다. `−`를 누르면 쪽 전체가 보입니다. 아래의 쪽 번호를 누르면 그 쪽으로 이동합니다.
- **HWPX의 메모는 쪽 아래에 나옵니다.** **크게 읽기**를 누르면 글이 큰 글자로 화면 폭에 맞춰 흐릅니다. 이때 넓은 표만 옆으로 밀어 봅니다.
- **두 번째부터 빠릅니다.** 첫 문서를 열 때 엔진(압축해서 약 9MB)을 받아 기기에 보관하고, 그 뒤에는 오프라인에서도 열립니다.
- 암호가 걸린 문서는 비밀번호를 묻습니다. 비밀번호는 저장하지 않습니다.

쪽 배치나 글꼴은 한컴오피스와 조금 다를 수 있습니다. DRM이 걸린 문서는 열 수 없습니다.

## 문서를 넘기는 방식

단축어가 문서를 Base64 텍스트로 클립보드에 복사하고 뷰어 주소를 엽니다. 뷰어에서 **복사된 문서 열기**를 누르면 읽습니다. 첫 줄의 파일 이름은 없어도 됩니다.

```
ihwp:파일이름
<Base64>
```

문서를 주소에 싣는 방식(`#d=…`)은 쓰지 않습니다. 실제 아이폰에서 48KB 문서(약 65,500자)를 넘겼을 때 203자만 도착했고, Safari 방문 기록에 문서가 남을 수도 있기 때문입니다. 이런 주소로 열리면 내용을 바로 지우고 **복사된 문서 열기**를 안내합니다.

## 배포

`main` 브랜치에 올리면 `.github/workflows/pages.yml`이 먼저 `npm test`를 돌리고, 통과하면 `scripts/build-site.sh`로 `dist/site`를 만들어 GitHub Pages에 배포합니다. 풀 리퀘스트에서는 테스트만 돌립니다. 처음 한 번은 저장소 **Settings → Pages → Build and deployment → Source**가 **GitHub Actions**여야 합니다.

## 구조

| 파일 | 역할 |
| --- | --- |
| `index.html`, `src/viewer.js`, `src/viewer.css` | 화면: 열기, 쪽 표시, 확대 |
| `src/hwpDocument.js` | 엔진 불러오기, 문서와 암호 문서 열기 |
| `src/jhwp/` | 읽기 전용 JS 엔진 jhwp([계획](docs/jhwp-plan.md), [1단계 결과](docs/jhwp-stage1.md), [모양](docs/jhwp-look.md)). HWPX의 "크게 읽기"와 메모를 맡는다. 기본 화면은 rhwp가 그린다 |
| `src/clipboardPayload.js` | 단축어가 복사한 텍스트 해석 |
| `src/safeSvg.js` | 문서에서 나온 쪽 그림에 허용한 태그와 속성만 남김 |
| `src/memoPlaces.js` | 메모가 어느 쪽의 것인지 찾기 |
| `src/passwordDialog.js` | 비밀번호 입력 창 |
| `sw.js` | 뷰어 파일을 기기에 보관(문서는 보관하지 않음) |
| `guide.html`, `privacy.html` | 단축어 안내, 개인정보처리방침 |
| `vendor/rhwp/` | rhwp 경량 엔진과 고지 |
| `scripts/engine/` | 경량 엔진을 만드는 도구 |

디자인 토큰과 버튼은 [PDF 문서 서명](https://github.com/dotori-forest/gakin)과 같습니다. 아이콘은 [Lucide](https://lucide.dev)를 쓰고, 상단 마크는 `scripts/icon.html`에서 만듭니다.

## 테스트

```bash
npm install --ignore-scripts
npx playwright install chromium webkit
npm test
```

Chromium과 WebKit(아이폰 Safari와 같은 계열)에서 아이폰 화면 크기로 확인합니다. 시험 문서는 실행할 때 만들며, 실제 문서는 저장소에 올리지 않습니다. `npm run build:site && npm run serve`로 로컬에서 볼 수 있습니다.

## 엔진 업데이트

`vendor/rhwp`는 공식 `@rhwp/core` 0.9.3에서 뷰어가 쓰는 기능만 남긴 것입니다(30MB → 23MB). `npm run build:engine`으로 다시 만들 수 있습니다. Python 3이 필요하고 몇 분 걸립니다.

```bash
EVERY=1 node scripts/engine/compare.mjs <rhwp.js> <rhwp_bg.wasm> <결과.json> <샘플폴더>
```

원본과 경량판에 각각 돌려 결과가 같은지 확인한 뒤 `build/`의 두 파일을 `vendor/rhwp/`로 복사합니다.

## 라이선스

MIT. 포함된 구성 요소의 고지는 `THIRD_PARTY_NOTICES.txt`에 있습니다.
