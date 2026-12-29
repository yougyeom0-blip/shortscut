# ✂️ 쇼츠컷 (Shortscut)

유튜브 롱폼 영상을 **9:16 쇼츠로 잘라 편집**하는 무료 웹앱 + 자동 컷편집 파이프라인입니다.
빌드 스텝 없는 순수 HTML/CSS/JS라서 Cloudflare Pages에서 바로 열리고(비밀번호 입장), 모든 API 키는 **브라우저 `localStorage`에만** 저장됩니다(서버·저장소에 절대 전송/커밋되지 않음).

**▶ https://shortscut.pages.dev/** (비밀번호 입장 — 한 번 입력하면 30일 쿠키로 유지)

기존 GitHub Pages 주소(https://yougyeom0-blip.github.io/shortscut/)도 그대로 남아 있습니다.

---

## 화면 구성 (3단계)

### 1️⃣ 실시간 인기
- YouTube Data API v3 `videos.list` (chart=mostPopular) / `search.list` (order=viewCount)
- 지역(🇰🇷🇺🇸🇯🇵 등) · 기간(24시간/7일/30일) · 카테고리 · 키워드 검색(🎮 게임, ⚡ 쇼츠, 🏆 브롤스타즈 퀵 버튼)
- 정렬: 조회수 · 좋아요 · **시간당 조회** · **바이럴 지수**(조회수 ÷ 구독자 × 100)
- 카드마다 썸네일, 제목, 채널, 조회수, 길이, 게시일, **🔥 급상승 TOP 3** 배지,
  **제목 20자 훅 체크** 배지(`제목 18자 ✓ 20자 훅` / `20자 권장 ↑5`), **쇼츠로 만들기 →** 원클릭
- API 키가 없으면 실제 구조 그대로의 **샘플(데모) 모드**로 동작하고, ⚙️ 설정에서 키를 넣으면 즉시 실데이터로 전환

### 2️⃣ 롱폼 · CC(재사용 허용)
- `search.list` + `videoLicense=creativeCommon` + `videoDuration=medium(4~20분)/long(20분+)`
- 키워드 · 길이 · 업로드 기간 · 정렬 · 「CC 영상만」 토글, 🟢 **CC 재사용 허용** 배지
- 썸네일/제목/조회수/시간당 조회/바이럴 지수/20자 훅 체크 + **쇼츠로 만들기 →**

### 3️⃣ 링크 → 쇼츠 제작
- 유튜브 URL 붙여넣기 → 영상 ID 자동 추출, 썸네일·제목·길이 미리보기
- **하이라이트 컷 구간 최대 10개** (시작~끝 초, `0:12` 형식 입력 가능, 컷별 제목·하단 자막)
- **9:16 실시간 쇼츠 프리뷰**: 상단 훅 제목바 + 중앙 영상(블러 배경/중앙 크롭) + 하단 자막이 입력하는 대로 즉시 반영, ◀ ▶ 로 컷 전환
- **스타일 템플릿 6종**: 🎮 다크 게임뉴스 · 🚨 속보 옐로우 · ⚡ 네온 바이럴 · 🤍 미니멀 화이트 · 🎬 블랙 시네마 · 👾 레트로 아케이드
  → 프리뷰와 `cuts_json`·`make_shorts.py` 렌더링(색·박스·테두리·상단 바)에 동시 반영
- 상단 훅 제목(20자 카운터 + 추천 제목 칩), 업로드 설명, 해시태그, 고정댓글 편집
- **✨ 스마트 초안 생성**(키 불필요): 제목 3종 · 컷 구간 · 자막 · 설명 · 해시태그 · 고정댓글을 로컬 휴리스틱으로 즉시 생성
- **🤖 Gemini 자동 추출**(선택, 무료 티어 키): 영상 설명/대본을 읽고 컷 구간·후킹 제목 3종·자막·고정댓글 추천 (`gemini-2.5-flash`, 브라우저 `localStorage` 키 전용)
- **⬇ .srt 자막 다운로드** · **📦 패키지(zip: meta.json + payload.json + short_N.srt) 다운로드**
- **📋 Actions 입력 JSON 복사** / **🚀 GitHub Actions 실행**(GitHub PAT, 로컬 저장 전용)
- **🗂 내 작업 보관함**: 만든 프로젝트를 자동 저장, 불러오기/삭제, **30일 후 자동 만료**(브라우저 `localStorage`)

---

## 무료 YouTube Data API v3 키 발급 (2분)

1. <https://console.cloud.google.com/> → 새 프로젝트 만들기
2. **API 및 서비스 → 라이브러리** → `YouTube Data API v3` → **사용 설정**
3. **사용자 인증 정보 → 사용자 인증 정보 만들기 → API 키** → 키 복사
4. (권장) 키 제한: **API 제한** → `YouTube Data API v3`만, **웹사이트 제한** → `https://shortscut.pages.dev/*` (예전 GitHub Pages 주소도 쓸 거면 `https://yougyeom0-blip.github.io/*` 함께)
5. 쇼츠컷 ⚙️ 설정 → YouTube API 키 붙여넣기 → 저장

> 무료 할당량은 하루 **10,000 유닛**. `videos.list`·`channels.list`는 1유닛이지만 **`search.list`(키워드 검색)는 호출당 100유닛**이라 하루 약 100회까지 검색할 수 있습니다.

**Gemini 키(선택)**: <https://aistudio.google.com/apikey> 에서 무료 발급 → ⚙️ 설정에 입력.

**GitHub PAT(선택)**: Fine-grained token → 이 저장소만 → 권한 `Actions: Read and write` + `Contents: Read`.

---

## 자동 컷편집 파이프라인

### `scripts/make_shorts.py`
`yt-dlp`로 지정 구간을 내려받아 `ffmpeg`로 **1080×1920 · 30fps** 세로 쇼츠를 만듭니다.

- 블러 배경(`blur`) 또는 중앙 크롭(`crop`)
- 상단 훅 타이틀 · 하단 자막 번인(한글 글꼴 자동 감지: Noto Sans CJK / 맑은 고딕 / Apple SD Gothic Neo)
- 스타일 템플릿 6종(색·박스·테두리·상단 액센트 바)
- 오디오 정규화 **-14 LUFS** (`loudnorm=I=-14:TP=-1.5:LRA=11`)
- 컷마다 `output/short_N.mp4` · `output/short_N.srt` · `output/thumbnail_N.jpg`, 전체 `output/meta.json`

```bash
python scripts/make_shorts.py --url "https://www.youtube.com/watch?v=VIDEOID" \
  --cuts '[{"start":12,"end":42,"title":"","caption":"핵심만 정리합니다"}]' \
  --title "이거 진짜 대박임" --style dark_news --crop-mode blur --outdir output

python scripts/make_shorts.py --payload payload.json     # 웹앱 패키지의 JSON 그대로
python scripts/make_shorts.py --input-file test.mp4 --cuts "0:12-0:42|자막|컷 제목"   # 로컬 파일로 테스트
```

### GitHub Actions (`.github/workflows/cut-shorts.yml`)
- 트리거: `workflow_dispatch` — 입력 `youtube_url`, `cuts_json`, `title`, `crop_mode`, `style`, `hashtags`, `description`, `pinned_comment`
- 웹앱의 **🚀 GitHub Actions 실행**(PAT) 또는 **📋 Actions 입력 JSON 복사** 후 GitHub 웹에서 수동 실행
- 결과: 실행 페이지 → **Artifacts → `shorts-mp4`** (zip) · 보관 14일 · 무료 러너

**⚠️ 실제 제한사항(솔직하게)**
- GitHub Actions 러너는 **데이터센터 IP**라서 유튜브가 봇 확인("Sign in to confirm you're not a bot")을 띄우는 경우가 있습니다. yt-dlp 최신 버전 + Deno(워크플로에서 자동 설치)로 대부분 완화되지만 **100% 보장은 없습니다**. 막히면 ① 집 PC `run_local.bat` ② 저장소 Secret `YT_COOKIES_B64`(브라우저에서 내보낸 `cookies.txt`를 base64로 인코딩한 값 — 워크플로가 `cookies.txt`로 복원해 `--cookie`로 사용) 중 하나로 해결하세요.
- 렌더링은 CPU 인코딩이라 컷 3~4개 기준 수 분 정도 걸립니다(러너 최대 45분).
- 공개 저장소의 Actions 로그·Artifact는 누구나 볼 수 있습니다. 개인 계정 쿠키(Secret)는 로그에 출력되지 않게 처리돼 있지만, 공개 저장소에 쿠키를 넣는 건 신중히 판단하세요(비공개 저장소면 안전).
- Artifact 다운로드에는 GitHub 로그인이 필요합니다.

### 집 PC(Windows)에서 실행 — `run_local.bat`
1. [Python 3](https://www.python.org/downloads/) (설치 시 **Add python.exe to PATH** 체크)
2. FFmpeg: PowerShell에서 `winget install Gyan.FFmpeg` (설치 후 새 창에서 실행)
3. (최신 YouTube 대응 권장) Deno: `winget install DenoLand.Deno` — 선택
4. 저장소를 내려받은 폴더에서:
   - 웹앱 3번 탭 → **📦 패키지(zip) 다운로드** → 압축 해제 → `run_local.bat payload.json`
   - 또는 더블클릭 후 링크·구간을 직접 입력(대화형)
5. 결과: `output/short_1.mp4`, `meta.json`, `short_1.srt`, `thumbnail_1.jpg`

`run_local.bat`는 최초 실행 시 `yt-dlp`를 자동 설치합니다.

---

## 보안 · 개인정보

- API 키·토큰은 **브라우저 `localStorage`에만** 저장되고, 요청은 각 서비스(YouTube/Gemini/GitHub)로 브라우저에서 직접 나갑니다. 중간 서버가 없습니다.
- 저장소에는 키·비밀번호·이메일·전화번호 등 개인정보가 전혀 없습니다(`.gitignore`에 `cookies.txt`, `output/`, `*.mp4` 등 제외).
- 커뮤니티 UI에서는 외부 텍스트를 항상 `textContent`로만 삽입합니다(XSS 방지).
- 작업 보관함은 30일 후 자동 만료되며, 설정 → 「키 모두 지우기」로 언제든 비울 수 있습니다.

## 저작권 안내

- CC(재사용 허용) 표시가 있는 영상은 원작자·원본 링크를 설명에 표기하는 조건으로 재사용이 허용됩니다.
- CC가 아닌 영상은 짧은 인용·리뷰·변형 목적이라도 권리자의 허락 범위를 확인하고 업로드하세요. 책임은 업로더에게 있습니다.

## 파일 구조

```
index.html                 웹앱 UI (3탭 + 설정 모달)
styles.css                 다크 테마 · 반응형
app.js                     API 연동 · 9:16 프리뷰 · 템플릿 · 보관함 · SRT/ZIP 내보내기
scripts/make_shorts.py     yt-dlp + ffmpeg 자동 컷편집 파이프라인
.github/workflows/cut-shorts.yml   무료 Actions 렌더 워크플로
run_local.bat              Windows 로컬 실행기
```

## 배포

- **Cloudflare Pages (주 배포)** — `https://shortscut.pages.dev/`. 정적 파일에 비밀번호 게이트 `_worker.js`(Pages Functions 고급 모드)를 더해 Direct Upload로 올립니다. 입장 비밀번호는 Cloudflare Pages 프로젝트의 환경변수 `SITE_PASSWORD`(Secret)에만 있고 저장소에는 없습니다. 비로그인 요청은 `/login`으로 보내고, 입장 후에는 30일짜리 HttpOnly 쿠키로 유지되며 `/logout`으로 로그아웃합니다.
- **GitHub Pages (기존 주소 유지)** — `main`과 같은 내용을 `gh-pages` 브랜치로 올려 게시합니다. 별도 빌드 단계가 없습니다.
