# 個別上書き

`selected/` の写真から生成されるデータを、観察記録ごとに上書きできます。

ファイル名は観察ページのslugに合わせます。

```text
overrides/20260520-tsumaguro-ooyokobai-01.yml
```

例:

```yaml
caption: 葉の上でじっとしていたツマグロオオヨコバイ。黄色い体色がよく目立つ個体だった。
memo: 葉上で静止
tags:
  - 葉上
```

上書きできる主な項目です。

```yaml
caption: 説明文
memo: メモ
category: 昆虫
group: ハチ
family: コハナバチ科
scientific_name: Lasioglossum scitulum
identification_status: 同定済み
tags:
  - 任意タグ
featured: true
```

`featured: true` を付けると、トップページの「おすすめ」に表示されます。
おすすめから詳細ページを開いた場合は、おすすめ写真だけを前後に移動できます。

編集後はプロジェクト直下で実行します。

```bash
npm run ingest
```
