import pathlib
d=pathlib.Path(__file__).parent
h=(d/'src/index.html').read_text()
h=h.replace('/*__CSS__*/',(d/'src/style.css').read_text()).replace('/*__ANALYSIS__*/',(d/'src/analysis.js').read_text()).replace('/*__MIDI__*/',(d/'src/midi.js').read_text()).replace('/*__SF2__*/',(d/'src/sf2.js').read_text()).replace('/*__GAME__*/',(d/'src/game.js').read_text())
(d/'dist').mkdir(exist_ok=True); (d/'dist/index.html').write_text(h); print(len(h))
