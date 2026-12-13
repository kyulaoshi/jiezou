# SoundFont 라이선스

이 프로젝트에 들어 있는 SoundFont 파일은 모두 상업적 이용, 수정, 재배포가 허용된 라이선스입니다. 아래 출처 표시를 게임 안(설정 → 음원 정보 · 라이선스)과 이 문서에 함께 넣었습니다.

키 소리는 두 가지 가상악기 중에서 고릅니다.

- **신디사이저:** Web Audio로 실시간 합성합니다. 음원 파일이 없습니다.
- **현악기:** 아래 SoundFont를 씁니다.

| 파일 | 원본 | 라이선스 | 상업적 이용 | 수정·재배포 | 출처 표시 |
|---|---|---|---|---|---|
| `assets/audio/soundfonts/NovaStrings_FluidR3.sf2` (10.6 MB, 현악기 8종) | FluidR3_GM v3.1 — Frank Wen | MIT | 가능 | 가능 | 저작권·허가 고지 포함 필수(아래 전문) |

## 1. NovaStrings_FluidR3.sf2 — FluidR3_GM 현악기 서브셋

- **원본 파일:** `FluidR3_GM.sf2` (148,398,306 bytes)
- **받은 곳:** Ubuntu 공식 패키지 `fluid-soundfont-gm` 3.1-5.3 (`apt-get download fluid-soundfont-gm`)
- **원저작자:** Frank Wen (기여자: Suren M. Seron, Scott Hanan, Steve Aupperle, Chris Gillman, Alex Taubr, Chris Prola, Andrew Klenk, Winfried Hubbe, Dylan, Tim, Gort, Uros Katic, Ethan Winer)
- **라이선스:** MIT. 원저작자 README에 "I hereby release Fluid under the MIT license"라고 적혀 있습니다. 패키지 고지문은 `FluidR3_GM_debian_copyright.txt`, 원본 README는 `FluidR3_GM_README.txt`에 원문 그대로 보관했습니다.
- **게임 포함 배포:** 가능. MIT 고지문만 함께 배포하면 됩니다(이 문서와 위 txt 파일).
- **변경 사항** (`tools/sf2tool.py`로 작업):
  - 키 소리에 쓰는 현악기 8종만 남겼습니다.
    - 포함된 악기(프로그램 번호): 40 Violin, 41 Viola, 42 Cello, 43 Contrabass, 44 Tremolo, 45 Pizzicato, 48 Strings, 49 Slow Strings
  - 30 kHz 이상인 샘플은 샘플레이트를 약 절반으로 낮췄습니다. 루프 길이가 정수가 되도록 변환 비율을 고르고 같은 비율로 sampleRate 값도 바꿔서, 재생 음정은 그대로 유지됩니다.
    - FluidSynth로 원본과 비교한 결과, 측정한 모든 음에서 차이가 0.1 cent 이내였습니다.
  - 정보(INFO) 영역의 이름과 설명을 수정했습니다.

### MIT License (FluidR3_GM)

```
Copyright © 2000-2002, 2008 Frank Wen <getfrank@gmail.com>
Copyright © 2008 Toby Smithe

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.
```

## 2. 조사했지만 포함하지 않은 자료

| 자료 | 라이선스 | 포함하지 않은 이유 |
|---|---|---|
| FluidR3_GM 원본 전체 (148 MB) | MIT | 키 소리에는 현악기만 필요하고, 원본은 GitHub 파일 크기 제한(100 MB)을 넘어서 서브셋으로 대체 |
| MuseScore General Lite (`MuseScore_General_Lite.sf3`, 40 MB, Ubuntu 패키지 `musescore-general-soundfont-small`) | MIT (일부 PD/CC0), 고지문 `MuseScore_General_debian_copyright.txt` | 법적으로는 사용 가능. 하지만 .sf3는 샘플이 Ogg Vorbis로 압축돼 있어 iOS Safari에서 확실히 재생되지 않고 용량도 커서 제외 |
| Salamander Grand Piano | CC BY 3.0 | 사용자 요청에 따라 피아노는 쓰지 않음 |
| TimGM6mb.sf2 | GPL-2 | 게임과 함께 배포하면 GPL 조건이 적용되므로 제외 |

## 3. SoundFont 바꾸기

다른 SoundFont를 쓰려면 다음 두 가지를 하면 됩니다.

1. `assets/audio/soundfonts/`에 파일을 둡니다.
2. `index.html`에서 `window.NOVA_SOUNDFONTS` 목록에 항목을 추가하고, 이 문서에 해당 파일의 라이선스를 기록합니다.
