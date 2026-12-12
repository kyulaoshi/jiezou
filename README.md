# NOVA BEAT — 실행 및 배포 안내

브라우저에서 바로 실행되는 모바일 리듬 게임입니다. `index.html` 파일 하나에 모든 코드가 들어 있으며, 서버나 빌드 도구 없이 동작합니다.

## 1. 스마트폰에서 바로 플레이

1. `index.html`을 HTTPS 정적 호스팅에 올립니다 (아래 2번 참고).
2. 휴대폰 브라우저(Safari / Chrome)에서 주소를 엽니다.
3. **음악 선택 → ＋ 내 음악 파일 추가**에서 mp3 / m4a / wav 파일을 고르면, 몇 초 동안 분석한 뒤 EASY / NORMAL / HARD 채보가 생성됩니다.
4. 홈에서 난이도를 고르고 **PLAY**를 누릅니다.
5. 처음 한 번은 **설정 → 탭으로 자동 보정**으로 기기 지연을 맞추면 판정이 정확해집니다.

팁: iOS Safari에서 *공유 → 홈 화면에 추가*를 하면 주소창 없이 전체 화면으로 실행됩니다. 아이폰 무음 스위치가 켜져 있으면 소리가 안 날 수 있으니 확인하세요.

## 2. 배포 방법 (무료, 5분)

**Netlify Drop (가장 간단)**
1. https://app.netlify.com/drop 에 접속합니다.
2. `index.html`이 들어 있는 폴더를 끌어다 놓습니다.
3. 발급된 `https://….netlify.app` 주소를 휴대폰에서 엽니다.

**GitHub Pages**
1. 새 저장소를 만들고 `index.html`을 올립니다.
2. Settings → Pages → Branch: `main` / root → Save를 누릅니다.
3. `https://아이디.github.io/저장소명/` 주소로 접속합니다.

**같은 와이파이에서 테스트 (PC → 폰)**
`python3 -m http.server 8000`을 실행한 뒤 휴대폰에서 `http://PC-IP:8000`으로 접속합니다. 일부 브라우저는 HTTP에서 기능을 제한하므로 실제 배포는 HTTPS를 권장합니다.

## 3. 음악을 게임에 기본 수록하기 (선택)

직접 권리를 가진 음악만 수록하세요. `index.html` 옆에 `music/` 폴더를 만들고, `<head>` 안에 다음 내용을 추가합니다.

```html
<script>
window.NOVA_SONGS = [
  { id: 'song1', title: '곡 제목', url: 'music/song1.mp3', chart: 'charts/song1_normal_4L.json' }
];
</script>
```

`chart`는 생략할 수 있습니다. 생략하면 처음 실행할 때 자동으로 분석해 생성합니다. 에디터의 **채보 내보내기**로 만든 JSON을 넣으면 수정한 채보가 기본값이 됩니다.

## 4. 구조

| 파일 | 내용 |
|---|---|
| `src/analysis.js` | 음악 분석(FFT·온셋·BPM·비트 트래킹·롱톤·무음·구간)과 난이도별 채보 생성, 검증 |
| `src/game.js` | 화면, 오디오 시계 동기화, 입력·판정·점수, 결과, 설정, 에디터 |
| `src/style.css`, `src/index.html` | UI |
| `build.py` | 위 파일을 합쳐 `dist/index.html` 생성 |
| `test/synth_test.js` | 정답 타이밍을 아는 합성 신호로 분석 정확도 측정 (`node test/synth_test.js 128`) |
| `test/e2e.py` | 헤드리스 크롬에서 실제 터치 이벤트로 전체 곡을 자동 플레이하는 테스트 |

**확장 포인트**
- 레인 수: 설정에서 3 / 4 / 5 / 6 / 9 레인을 고를 수 있습니다. 레인 수별로 채보가 따로 생성·저장됩니다.
- 난이도 파라미터: `analysis.js`의 `DIFF` 표 (격자 분할, 최소 간격, 동시 노트 비율, 롱노트 최소 길이 등)
- 판정 범위: 설정에서 Perfect / Great / Good / Bad 값을 ms 단위로 바꿀 수 있습니다.
- 데스크톱 키보드: 4레인은 D / F / J / K, 에디터에서는 스페이스(재생), Delete(삭제), Ctrl+Z(되돌리기)

## 5. 동기화 설계

- 노트 위치와 판정은 모두 **오디오 하드웨어 출력 시각**(`AudioContext.getOutputTimestamp`)을 기준으로 계산합니다. setInterval이나 프레임 수에는 의존하지 않습니다. 따라서 프레임이 떨어져도 노트와 음악이 어긋나지 않습니다.
- 터치 판정은 이벤트가 발생한 시각(`event.timeStamp`)을 같은 시계로 환산해 계산하므로, 렌더링 지연과 상관이 없습니다.
- 일시정지 후 재개하면 정지 지점에서 3초 카운트다운 뒤 정확히 이어서 재생합니다. 앱이 백그라운드로 가면 자동으로 일시정지됩니다.
