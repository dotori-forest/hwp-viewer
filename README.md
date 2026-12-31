# 한글 문서 보기

웹 주소: <https://dotori-forest.github.io/hwp-viewer/>

아이폰에서 한글 문서(HWP·HWPX)를 **앱 설치 없이** 엽니다. 유료 앱이나 서버 변환 없이 Safari 안에서 바로 그립니다.

- **파일이 밖으로 나가지 않습니다.** 모든 처리가 브라우저 안에서 끝나고, 페이지의 콘텐츠 보안 정책이 다른 주소로의 연결을 막습니다.
- **공유 메뉴에서 엽니다.** 아이폰 단축어가 문서를 클립보드로 넘기고 뷰어를 엽니다. 만드는 방법은 [단축어 안내](https://dotori-forest.github.io/hwp-viewer/guide.html)에 있습니다.
- **파일을 직접 골라도 됩니다.** PC에서는 끌어다 놓을 수도 있습니다.
- **두 번째부터 빠릅니다.** 엔진(압축해서 약 9MB)을 기기에 보관해 오프라인에서도 열립니다.
- 암호가 걸린 문서는 비밀번호를 묻습니다. 비밀번호는 저장하지 않습니다.

쪽 배치나 글꼴은 한컴오피스와 조금 다를 수 있습니다. DRM이 걸린 문서는 열 수 없습니다.

## 문서를 넘기는 방식

단축어가 문서를 Base64 텍스트로 클립보드에 복사하고 뷰어 주소를 엽니다. 뷰어에서 **복사된 문서 열기**를 누르면 읽습니다. 첫 줄의 파일 이름은 없어도 됩니다.

```
ihwp:파일이름
<Base64>
```

시험 기능으로, 주소에 문서를 담으면 누르지 않아도 바로 열립니다. 실제 아이폰에서는 아직 성공을 확인하지 못했습니다. 끝 표시는 `&end`이고 `.`도 받습니다. 끝 표시가 없으면 파일 구조로 온전한지 확인하고(`src/wholeFile.js`), 확실하지 않으면 열지 않습니다. PC의 Chromium과 WebKit에서는 약 1.5MB 문서까지 열렸고, 더 크면 브라우저가 주소를 막습니다. 아이폰의 한계는 다를 수 있습니다.

```
https://dotori-forest.github.io/hwp-viewer/#d=<Base64>&end
```

`#` 뒤는 서버로 가지 않고 뷰어가 읽는 즉시 주소에서 지우지만, Safari 방문 기록에 문서 내용이 남거나 iCloud 동기화로 다른 기기에 넘어갈 수 있습니다. 그래서 기본은 클립보드 방식이고, 업무 문서나 민감한 문서에는 자동 열기를 권하지 않습니다.

## 배포

`main` 브랜치에 올리면 `.github/workflows/pages.yml`이 먼저 `npm test`를 돌리고, 통과하면 `scripts/build-site.sh`로 `dist/site`를 만들어 GitHub Pages에 배포합니다. 풀 리퀘스트에서는 테스트만 돌립니다. 처음 한 번은 저장소 **Settings → Pages → Build and deployment → Source**가 **GitHub Actions**여야 합니다.

## 구조

| 파일 | 역할 |
| --- | --- |
| `index.html`, `src/viewer.js`, `src/viewer.css` | 화면: 열기, 쪽 표시, 확대 |
| `src/hwpDocument.js` | 엔진 불러오기, 문서와 암호 문서 열기 |
| `src/clipboardPayload.js` | 단축어가 복사한 텍스트 해석 |
| `src/wholeFile.js` | 끝 표시가 없는 문서가 잘리지 않았는지 구조로 확인 |
| `src/safeSvg.js` | 문서에서 나온 쪽 그림에서 실행 요소와 외부 참조 제거 |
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
