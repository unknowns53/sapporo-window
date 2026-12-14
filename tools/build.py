# src/ の部品を一枚の HTML に組み立て、壁紙用の zip も作る。使い方: python3 tools/build.py
import pathlib, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, WALL, DIST = ROOT / 'src', ROOT / 'wallpaper', ROOT / 'dist'
PARTS = {'/*PAINT*/': 'paint.js', '/*CORE*/': 'core.js', '/*RIDGE*/': 'ridge0.js', '/*UI*/': 'ui.js'}
WALL_FILES = ['install.cmd', 'install.ps1', 'uninstall.cmd', 'uninstall.ps1', 'update-wallpaper.ps1']

page = (SRC / 'page.html').read_text(encoding='utf-8')
for mark, name in PARTS.items():
    text = (SRC / name).read_text(encoding='utf-8')
    # 部品はそのまま <script> の中に入るので、閉じタグが混じるとページが壊れる
    assert '</script' not in text.lower(), name
    assert page.count(mark) == 1, mark
    page = page.replace(mark, text)

DIST.mkdir(exist_ok=True)
html = DIST / 'sapporo-window.html'
html.write_bytes(page.encode('utf-8'))
with zipfile.ZipFile(DIST / 'sapporo-wallpaper.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(html, 'sapporo-wallpaper/sapporo-window.html')
    for name in WALL_FILES:
        z.write(WALL / name, 'sapporo-wallpaper/' + name)
print('built', html, DIST / 'sapporo-wallpaper.zip')
