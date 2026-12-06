// 大分類（カテゴリ）の定義です。
// 分類ページやトップページの「分類から探す」、タグページのセクション分けは、
// この定義の見出し・並び順で生成されます。
// 自分が扱う分類群に合わせて、追加・削除・並べ替えをしてください。
//
// 各カテゴリの項目:
//   id:         英小文字の識別子（URL には使いません。内部の識別用です）
//   label:      表示名（見出しになります）
//   categories: 分類辞書（data/taxa.yml）の category 欄や取り込み時の推定で
//               使われるカテゴリ名のうち、この大分類に属するもの
//   groups:     この大分類に属する分類群（group）の並び順
//
// どのカテゴリの groups にも含まれない分類群は、自動的に最後尾の
// 「その他」にまとめられます。

export const categories = [
  {
    id: "insects",
    label: "昆虫・節足動物",
    categories: ["昆虫", "クモ", "多足類", "甲殻類"],
    groups: [
      "チョウ",
      "ガ",
      "トンボ",
      "カワゲラ",
      "バッタ",
      "カマキリ",
      "ハサミムシ",
      "カメムシ",
      "甲虫",
      "ハチ",
      "ハエ・アブ",
      "アリ",
      "クモ",
      "ザトウムシ",
      "ダニ",
      "ムカデ",
      "ヤスデ",
      "エビ・カニ",
      "ワラジムシ・ダンゴムシ"
    ]
  },
  {
    id: "birds",
    label: "鳥類",
    categories: ["鳥類"],
    groups: ["鳥類"]
  },
  {
    id: "mammals",
    label: "哺乳類",
    categories: ["哺乳類"],
    groups: ["哺乳類"]
  },
  {
    id: "reptiles",
    label: "爬虫類",
    categories: ["爬虫類"],
    groups: ["カメ", "ヘビ", "トカゲ"]
  },
  {
    id: "amphibians",
    label: "両生類",
    categories: ["両生類"],
    groups: ["カエル", "サンショウウオ"]
  },
  {
    id: "fish",
    label: "魚類",
    categories: ["魚類"],
    groups: ["魚"]
  },
  {
    id: "mollusks",
    label: "軟体動物",
    categories: ["軟体動物"],
    groups: ["カタツムリ", "ナメクジ", "二枚貝", "巻貝"]
  },
  {
    id: "plants",
    label: "植物",
    categories: ["植物"],
    groups: ["植物"]
  },
  {
    id: "fungi",
    label: "菌類",
    categories: ["菌類"],
    groups: ["菌類"]
  },
  {
    id: "other-animals",
    label: "その他の動物",
    categories: ["環形動物", "扁形動物"],
    groups: ["ミミズ", "ヒル", "扁形動物"]
  }
];

// 定義にない分類群の受け皿です。通常は編集不要です。
export const otherCategory = {
  id: "other",
  label: "その他",
  categories: [],
  groups: []
};
