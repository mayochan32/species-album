# species-album

身近な生き物の写真を、分類・季節・タグで探せる静的サイトとして公開するためのシステムです。
写真をフォルダに入れてコマンドを1つ実行するだけで、ファイル名とEXIFから観察データを自動生成し、公開用のWebサイトをビルドできます。

- 昆虫だけでなく、鳥類・哺乳類・爬虫類・両生類・魚類・植物・菌類など、さまざまな分類群に対応できます（大分類は設定ファイルで自由に変更可能）
- 撮影地は保全のため市区町村単位までしか公開しません。公開用画像からGPSなどのEXIFは除去されます
- 静的サイト（Astro）なので、Cloudflare Pages などの静的ホスティングにそのままデプロイできます

> このシステムは、個人サイト「犬山の生き物（β）」（https://inuyama-ikimono.pages.dev/ ）の運用コードを汎用化して公開したものです。

## 必要環境

- Node.js 20 以上（Astro 5 の要件に準じます）
- npm

## セットアップ

```bash
git clone <このリポジトリのURL>
cd species-album
npm install
```

まず設定ファイルを自分のサイトに合わせて書き換えます（次の節）。そのあと開発サーバーで確認できます。

```bash
npm run dev
```

## 設定ファイル

### サイト設定: `src/config/site.mjs`

サイト名、説明文、著作権者、連絡先、既定の観察地（国・都道府県・市区町村・緯度経度・ズーム）をまとめた設定です。Astro 側と取り込みスクリプトの双方がこのファイルを参照します。

主な項目:

- `name`: サイト名（ヘッダーやトップページの見出し）
- `shortName`: 短いサイト名（各ページのタイトル末尾）
- `englishName`: 英語表記
- `description`: サイトの説明文
- `author` / `contactEmail`: フッターなどに表示する著作権者と連絡先
- `defaultLocation`: 既定の観察地。緯度・経度は市区町村の中心付近で構いません

### 大分類: `src/config/categories.mjs`

分類ページやトップページの「分類から探す」、タグページのセクション分けは、この定義の見出しと並び順で生成されます。

各カテゴリは次の項目を持ちます。

- `id`: 英小文字の識別子
- `label`: 表示名（見出し）
- `categories`: 分類辞書の `category` 欄の値のうち、この大分類に属するもの
- `groups`: この大分類に属する分類群（`group`）の並び順

どのカテゴリにも含まれない分類群は、自動的に最後尾の「その他」にまとめられます。扱う分類群が変わったら、このファイルを編集してください。

### 観察地: `data/location.yml`

写真のGPSから観察地を決めるための設定です。

- `default`: GPSが無い場合などの既定の観察地。通常は `src/config/site.mjs` の `defaultLocation` と同じ値を書きます（このファイルに `default` が無い場合は site.mjs の値が使われます）
- `gps_places`: GPSが範囲（`bounds`）内だった場合に使う観察地のリスト。GPSの詳しい座標は公開せず、市区町村の中心付近に丸めて表示します

### 公開URL: `astro.config.mjs`

`site` に公開先のURLを設定してください（サイトマップ生成に使われます）。

### 配置パス（base）

既定はドメイン直下へのルート配置（`/`）です。サイト内のリンクや画像のパスはすべて `src/lib/paths.ts` の `withBase()` が Astro の `base` 設定に合わせて組み立てるので、コードに絶対パスを書く必要はありません。

サブパスに置く場合（例: `https://example.com/species-album/`）は、ビルド時に環境変数で指定してください。

```bash
ASTRO_BASE=/species-album npm run build
```

Cloudflare Pages のようにドメイン直下（または独自ドメインのルート）に配置する場合は、何も指定しなくて構いません。

## 写真の追加と ingest の流れ

### 1. 写真を置く

`selected/` に写真を入れます。ファイル名は次の形式です。

```text
YYYYMMDD_和名_連番_任意メモ.jpg
```

例:

```text
20260524_ナミアゲハ_01_吸蜜.jpg
20260524_ナミアゲハ_02_翅表.jpg
20260525_ハムシの仲間_01_未同定.jpg
```

任意メモは省略できます。

```text
20260524_ナミアゲハ_01.jpg
```

種の同定が終わっていない写真は、和名または任意メモに `未同定` を入れます。`未分類` と書かれたファイル名も取り込み時に `未同定` へ寄せます。

```text
20260525_未同定_01.jpg
20260525_ハチの仲間_01_未同定.jpg
```

規約外のファイル名は、取り込み時に自動で整形されます（ファイル名に含まれる日本語を和名として抽出し、EXIFの日付から規約に沿った名前へ変換。日本語名を抽出できない写真は `未同定` としてリネームされます）。

ファイル名に `卵`、`幼虫`、`交尾`、`頭` など `data/custom-tags.yml` に定義した属性タグが含まれる場合は、和名から切り離して任意メモに移し、取り込み後に属性タグとして付きます。

### 2. 取り込む

```bash
npm run ingest
```

このコマンドで次を実行します。

- 規約外のファイル名を自動で整形
- ファイル名から和名、連番、任意メモを取得
- EXIFから撮影日とカメラ情報を取得
- `data/taxa.yml` から分類、学名、タグを補完
- GPSなどのEXIFを含まない公開用WebP画像を生成（`public/images/`）
- `src/data/observations.json` を生成
- 辞書にない和名を `data/taxa.todo.yml` に追加

一度処理した写真は `.cache/ingest-cache.json` にメタデータを保存し、次回以降は変更のない写真の処理をスキップします。`selected/` から削除した写真の公開用WebP画像は自動で削除されます。

辞書にない和名の写真は、同定状態が「未同定」になります。分類群は、名前からの推定が付く場合があり、推定も付かない場合は「未分類」として取り込まれます（分類群を決め打ちで確定させることはしません）。辞書にない和名は `data/taxa.todo.yml` に自動で追加されますが、そこに載っている間は未確認扱いで、再取り込みしても「未同定」のまま変わりません。分類を確認したら `data/taxa.yml` に移すか、`taxa.todo.yml` 上で補完してください。

### 3. 確認してビルドする

```bash
npm run dev      # ローカルで表示確認
npm run build    # 公開用ビルド（dist/ に出力）
```

## 分類辞書の書き方: `data/taxa.yml`

和名をキーにして、分類情報を補完する辞書です。写真のファイル名の和名と一致するエントリがあると、slug・学名・分類群・科・タグが自動で付きます。

```yaml
ナミアゲハ:
  slug: namiageha
  scientific_name: Papilio xuthus
  category: 昆虫
  group: チョウ
  family: アゲハチョウ科
  tags:
    - チョウ目
    - チョウ
    - アゲハチョウ科
```

各項目:

- `slug`: URLと画像ファイル名に使います。半角英数字とハイフンが必須です
- `scientific_name`: 学名。分からなければ空欄で構いません
- `category`: 大きな分類。`src/config/categories.mjs` の `categories` と対応させます
- `group`: 分類群。`src/config/categories.mjs` の `groups` と対応させます
- `family`: 科名
- `identification_status`: 同定状態。未同定のものには「未同定」と書きます（省略時は同定済み扱い）
- `tags`: 付けるタグのリスト

分類群ごとの書き方のコツ:

- 昆虫・鳥類は「目」を tags に入れると検索しやすくなります（例: チョウ目、カワセミならブッポウソウ目）
- 植物は目ではなく科を中心に書きます（例: ソメイヨシノならバラ科）
- 鳥類・哺乳類・植物・菌類の例は、付属のサンプル辞書（`data/taxa.yml`）に各分類群1〜2件ずつ入っています

### 登録の例: 植物と菌類

写真を `selected/` に置いて `npm run ingest` を実行すると、辞書にない名前は `data/taxa.todo.yml` に自動で追加されます（未確認扱い）。例として、桜の写真を撮った場合:

```text
20260405_ソメイヨシノ_01_満開.jpg
```

`taxa.todo.yml` に追加されたら、分類を確認して `data/taxa.yml` に移します。植物は科を中心に書きます:

```yaml
ソメイヨシノ:
  slug: someyoshino
  scientific_name: Cerasus × yedoensis
  category: 植物
  group: サクラ
  family: バラ科
  tags:
    - バラ科
    - サクラ
```

菌類も同じ手順です（例: シイタケなら `category: 菌類`、`family: ホンシメジ科`、学名 *Lentinula edodes*）。

### 登録の例: 未同定のもの

種が分からない写真は、ファイル名に `未同定` を入れるか、辞書登録をしないままにします:

```text
20260525_キノコの仲間_01_未同定.jpg
```

この写真は分類群「未分類」・同定状態「未同定」として取り込まれます。後から種が分かったら `data/taxa.yml` に登録して再取り込みすると、同定済みとして扱われます。なお `taxa.todo.yml` に載っている間は未確認扱いなので、再取り込みしても「未同定」のまま変わりません。

## 前提と適用範囲

このテンプレートは次の前提で作られています。自分のサイトに合わせて、該当する箇所を変更してください。

- 日本語・和名が前提です。種名の表示・検索・URLの slug は和名から作られます。英語名のみで運用する場合は、辞書と表示文言の見直しが必要です
- 種の説明の下書きは日本語版Wikipediaを参照します（`npm run update-species-notes`）。日本語版にページがない種は下書きが作られません
- 日時は日本時間（JST）で扱います。季節・撮影月の分類もJST基準です
- 公開ページには「種の同定にAIを使用しています」という表記が出ます。同定にAIを使わない運用の場合は、レイアウト側（`src/layouts/BaseLayout.astro` 付近）の表記を変更してください
- サンプル設定の観察地（東京都千代田区）と連絡先の例示値は、あくまで例です。`src/config/site.mjs` と `data/location.yml` で自分のものに差し替えてください

学名はGBIF Species APIから補完もできます。

```bash
npm run enrich-taxa
npm run ingest
```

GBIFで候補が1つに絞れたものだけ `scientific_name` に入ります。

## 種ページの説明: `data/species-notes.yml`

種ページに表示する図鑑的な説明は `data/species-notes.yml` で管理します。写真を追加して `npm run ingest` を実行したあと、新しく増えた種の説明データを用意するには次を実行します。

```bash
npm run update-species-notes
```

日本語版Wikipediaに同名ページがある場合は、その本文を参照して概要・時期・環境・特徴などの下書きを補完します。`status` は `draft`（下書き）、`reviewed`（確認済み）、`needs_check`（要確認）、`no_info`（情報なし）のいずれかです。公開ページでは空欄の項目は `ー` と表示されます。

## 種名の表記ゆれ確認

```bash
npm run check-names
```

似た種名の候補が `data/name-warnings.yml` に出力されます。同じ種に寄せる場合は `status: confirmed` にして `chosen_name` に採用する名前を書き、別種として残す場合は `status: ignored` にします。確定後は次でリネームします。

```bash
npm run apply-name-fixes -- --dry-run   # まずドライラン
npm run apply-name-fixes
npm run ingest
```

## ローカル管理ページ

おすすめ表示、写真の説明文、分類、種ページの説明などは、ローカル専用の管理ページから編集できます。

```bash
npm run admin
```

起動したらブラウザで `http://127.0.0.1:8787/` を開きます（ポートを変える場合は `ADMIN_PORT=8788 npm run admin`）。

管理ページで保存した内容は元写真には書き込まれず、`overrides/<slug>.yml` に上書き情報として保存されます。写真まわりの変更を公開サイトへ反映するには、保存後に `npm run ingest` を実行してください。種の説明だけの変更は `data/species-notes.yml` の更新だけで反映されます。

観察地は次の順で決まります。

1. 管理ページで観察地を保存した写真は、その設定を最優先
2. 写真のEXIFにGPSがあり、`data/location.yml` の `gps_places` の範囲内なら、その市区町村
3. それ以外は `data/location.yml` の `default`（無ければ `src/config/site.mjs` の `defaultLocation`）

## Cloudflare Pages へのデプロイ

Cloudflare Pages のプロジェクト設定:

```text
Build command: npm run build
Build output directory: dist
```

GitHub と連携させれば、push のたびに自動デプロイできます。プロジェクト名は `wrangler.toml` の `name`（初期値は `species-album`）に合わせてください。

手動でデプロイする場合は、ビルド成果物をアップロードします。

```bash
npm run build
npx wrangler pages deploy dist --project-name species-album --branch main
```

独自ドメインを使う場合は、Cloudflare Pages のカスタムドメイン設定に加えて、`astro.config.mjs` の `site` を実際のURLに変更してください。

## 写真追加から公開までの流れ（まとめ）

1. `selected/` に公開したい写真を入れる
2. `npm run ingest` で公開用画像と観察データを生成する
3. `未同定` になった写真や分類に問題がないか管理ページで確認する
4. `npm run update-species-notes` で新しく増えた種の説明データを追加する
5. `npm run dev` で表示を確認する
6. `npm run build` で公開用ビルドが成功することを確認する
7. コミットして push する（Cloudflare Pages 連携済みなら自動で公開されます）

`public/images/large/` と `public/images/thumb/` の公開用画像は生成物のため git では管理しません。バックアップが必要な場合は、`selected/` の元写真を別途保管してください。

まっさらから再生成したい場合だけ、生成物を消してから取り込み直します（実行前に元写真と git の保存状態を確認してください）。

```bash
rm -rf .cache
rm -rf public/images/large/*.webp public/images/thumb/*.webp
npm run ingest
npm run build
```

## ライセンス

MIT License です。詳細は [LICENSE](LICENSE) を参照してください。

なお、ライセンスが適用されるのは本システムのコードと付属ドキュメントです。利用者が追加した写真や文章の権利は、それぞれの作者に帰属します。
