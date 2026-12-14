# 札幌の夕日の窓

札幌の都心に近い高い窓から、藻岩山から手稲山までの山並みと街を見下ろす一枚絵です。
時刻・季節・天気・積雪の深さに合わせて、空の色、雲、街明かり、雪の積もり方を描き分けます。
絵はすべてコードで描いていて、筆で塗ったような質感にしています。

Windows では、15分ごとに今の天気で描き直して壁紙にする仕組みも付いています。

## 中身

```
src/        ページの部品
  page.html   ページの骨組み（下の部品を埋め込む場所がある）
  paint.js    空・山・街を筆塗り風に描く
  core.js     地理・太陽の位置・稜線の計算（DOM に触らないので node でも動く）
  ridge0.js   視点からの稜線（標高データから計算した値を埋め込んだもの）
  ui.js       ページの操作と、壁紙モード（?wall=1）
wallpaper/  Windows 用の壁紙スクリプト
tools/      組み立てと補助の道具
dist/       組み立てた成果物（git には入れない）
```

## 組み立て

Python 3 だけで組み立てられます。

```
python3 tools/build.py
```

`dist/sapporo-window.html`（そのままブラウザで開ける一枚のページ）と、
`dist/sapporo-wallpaper.zip`（壁紙のインストール一式）ができます。

## 壁紙として使う（Windows）

1. `dist/sapporo-wallpaper.zip` を展開する
2. `install.cmd` をダブルクリックする

管理者の権限は要りません。今のユーザーだけにタスク スケジューラのタスク `SapporoWindowWallpaper` を登録し、
`%LOCALAPPDATA%\SapporoWindow` にファイルを置きます。
5分ごとと、サインイン・スリープ明けに画面の並びを確かめ、並びが変わったときか前回から14分たったときに描き直します。
気象庁のアメダス（札幌）から気温・降水・日照・積雪を読み、Microsoft Edge を画面なしで動かして絵を書き出し、画面ごとに貼ります。

外すときは、展開したフォルダの `uninstall.cmd` を実行します。

画素の細かさが違う画面を混ぜて使う（4K と フル HD など）と、画面をまたいだ山の角度が揃いません。

## 補助の道具（node）

```
npm install
npm run preview -- [出力フォルダ] [場面名の一部]   # 代表的な9場面を PNG に書き出す（既定は dist/preview）
npm run ridge                                       # 標高タイルから稜線を計算し直して src/ridge0.js を書き換える
```

## 使っているデータ

- 標高（稜線の初期値）：AWS Open Data の Terrain Tiles（Terrarium 形式、ズーム12）
- 標高（ページを開いたとき）：国土地理院 標高タイル（dem_png）。読めたときは稜線をこれで計算し直す
- 天気：気象庁 アメダス（札幌）
- 字体：Google Fonts の Zen Kaku Gothic New
