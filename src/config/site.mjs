// サイト全体の設定です。
// Astro 側（src/ 配下）と取り込みスクリプト（scripts/ 配下）の双方がここを参照します。
// 自分のサイトとして使う場合は、このファイルの値を書き換えてください。
//
// defaultLocation は「既定の観察地」です。写真の EXIF に GPS が無い場合や、
// GPS が data/location.yml の gps_places の範囲外だった場合に使われます。
// 撮影地は保全のため市区町村単位までしか公開されません。
// ここに書く緯度・経度は市区町村の中心付近で構いません。

export const site = {
  // サイト名（ヘッダーのブランド表示やトップページの見出しに使います）
  name: "生き物観察アルバム",
  // 短いサイト名（各ページのタイトル末尾などに使います）
  shortName: "生き物アルバム",
  // 英語表記（トップページの eyebrow などに使います）
  englishName: "Species Album",
  // サイトの説明文（トップページのリード文や meta description の既定値）
  description: "身近な生き物を、写真と観察メモで静かに蓄積していくアーカイブです。",
  // 写真の著作権者として表示する名前
  author: "サイト運営者",
  // 連絡先メールアドレス（フッターや about ページに表示します）
  contactEmail: "you@example.com",
  // 既定の観察地（サンプル値です。自分の観察地に書き換えてください）
  defaultLocation: {
    countryCode: "JP",
    country: "日本",
    region: "東京都",
    municipality: "千代田区",
    latitude: 35.6812,
    longitude: 139.7671,
    zoom: 7
  }
};

// 「東京都千代田区」のような、都道府県＋市区町村の表示用ラベルです。
export const areaLabel = `${site.defaultLocation.region}${site.defaultLocation.municipality}`;

// 取り込み時に全写真へ付ける地域タグです（例: 「千代田区の生き物」）。
export const areaTag = `${site.defaultLocation.municipality}の生き物`;
