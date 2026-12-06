import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import observations from "../src/data/observations.json" with { type: "json" };

const notesPath = path.join(process.cwd(), "data", "species-notes.yml");
const wikipediaApi = "https://ja.wikipedia.org/w/api.php";
const userAgent = "species-album/0.1";

const notes = fs.existsSync(notesPath)
  ? YAML.parse(fs.readFileSync(notesPath, "utf8")) ?? {}
  : {};
const observationsByName = new Map();

for (const observation of observations) {
  const rows = observationsByName.get(observation.japaneseName) ?? [];
  rows.push(observation);
  observationsByName.set(observation.japaneseName, rows);
}

let enriched = 0;
let fallback = 0;

for (const [name, rows] of [...observationsByName.entries()].sort(([a], [b]) => a.localeCompare(b, "ja"))) {
  const current = notes[name] ?? {};
  const observation = rows[0];
  const months = [...new Set(rows.map((row) => Number(row.date.slice(5, 7))))].sort((a, b) => a - b);
  const monthText = months.length > 0
    ? `このサイトでは${months.map((month) => `${month}月`).join("、")}に記録があります。`
    : "";

  let next = {
    ...current,
    season: current.season || `${monthText}一般的な出現時期は地域や年の気候で変わるため、詳細は確認中です。`,
    ...fallbackNote(name, observation, monthText),
    ai_generated: true,
    reviewed: false
  };

  if (current.wikipedia_url) {
    try {
      const extract = await fetchWikipediaExtract(current.wikipedia_url);
      if (extract) {
        next = {
          ...next,
          ...noteFromWikipediaExtract(name, observation, extract, monthText),
          wikipedia_url: current.wikipedia_url,
          sources: mergeSources(current.sources, [{ title: "Wikipedia", url: current.wikipedia_url }]),
          status: "draft",
          ai_generated: true,
          reviewed: false
        };
        notes[name] = normalizeNote(next);
        enriched += 1;
        continue;
      }
    } catch (error) {
      console.warn(`Wikipedia extract skipped for ${name}: ${error.message}`);
    }
  }

  next.status = "needs_check";
  next.sources = mergeSources(current.sources, []);
  fallback += 1;
  notes[name] = normalizeNote(next);
}

writeNotes(notes);
console.log(`Species notes enriched from Wikipedia: ${enriched}, fallback drafts: ${fallback}`);

async function fetchWikipediaExtract(url) {
  const title = decodeURIComponent(new URL(url).pathname.replace(/^\/wiki\//u, "").replaceAll("_", " "));
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    redirects: "1",
    prop: "extracts",
    explaintext: "1",
    titles: title
  });
  const response = await fetch(`${wikipediaApi}?${params}`, {
    headers: { "User-Agent": userAgent }
  });
  if (!response.ok) {
    throw new Error(`Wikipedia API request failed: ${response.status} ${response.statusText}`);
  }
  const data = await response.json();
  const page = data.query?.pages?.[0];
  return page?.extract ?? "";
}

function noteFromWikipediaExtract(name, observation, extract, monthText) {
  const lead = cleanSection(sectionBeforeFirstHeading(extract));
  const morphology = cleanSection(findSection(extract, ["形態", "特徴", "外見"]));
  const ecology = cleanSection(findSection(extract, ["生態", "習性", "生活史", "生活環", "発生"]));
  const distribution = cleanSection(findSection(extract, ["分布", "生息地", "生息環境"]));
  const similar = cleanSection(findSection(extract, ["類似種", "近縁種"]));
  const conservation = cleanSection(findSection(extract, ["保全状況", "人間との関係", "外来種問題"]));

  const group = observation.group || observation.category || "生き物";
  const summary = summarizeSentences(lead, 2)
    || `${name}は、${group}として記録している生き物です。`;
  const generalSeason = extractSeasonText([ecology, morphology, lead, distribution, extract].join(" "));
  const season = generalSeason ? [
    generalSeason,
    monthText
  ].filter(Boolean).join("") : "";

  return normalizeNote({
    summary,
    season: season || "一般的な出現時期は確認中です。",
    habitat: summarizeSentences(distribution || ecology, 2) || fallbackHabitat(observation),
    features: summarizeSentences(morphology || lead, 3) || fallbackFeatures(observation),
    behavior: summarizeSentences(ecology, 3) || fallbackBehavior(observation),
    similar_species: summarizeSentences(similar, 3) || fallbackSimilar(observation),
    conservation: summarizeSentences(conservation, 2) || fallbackConservation(observation)
  });
}

function fallbackNote(name, observation, monthText) {
  return normalizeNote({
    summary: `${name}は、${observation.group || observation.category || "生き物"}として記録している生き物です。`,
    season: "一般的な出現時期は確認中です。",
    habitat: fallbackHabitat(observation),
    features: fallbackFeatures(observation),
    behavior: fallbackBehavior(observation),
    similar_species: fallbackSimilar(observation),
    conservation: fallbackConservation(observation)
  });
}

function fallbackHabitat(observation) {
  switch (observation.group) {
    case "鳥類":
    case "鳥":
      return "林、草地、水辺、農地、市街地周辺など、種によって利用する環境が異なります。この種の詳しい生息環境は確認中です。";
    case "チョウ":
    case "ガ":
      return "成虫は草地、林縁、庭、公園などで見られることがあります。幼虫の食草・食樹によって見つかりやすい場所が変わります。";
    case "クモ":
      return "草地、林縁、樹木、建物周辺などで見られることがあります。網を張る場所や歩き回る場所は種によって異なります。";
    case "カエル":
      return "水田、池、湿地、林縁など、水辺や湿った環境と関わりの深い場所で見られることがあります。";
    case "トカゲ":
    case "カメ":
      return "日当たりのよい地面、水辺、石垣、林縁などで見られることがあります。体温調節のため日光浴をすることがあります。";
    default:
      return "身近な自然環境の中で見られることがあります。詳しい生息環境は確認中です。";
  }
}

function fallbackFeatures(observation) {
  switch (observation.group) {
    case "鳥類":
    case "鳥":
      return "体の大きさ、羽色、くちばしの形、尾の長さ、姿勢などが識別の手がかりになります。鳴き声や行動も重要です。";
    case "チョウ":
      return "翅の色や斑紋、翅を開いた時と閉じた時の模様、飛び方が識別の手がかりになります。";
    case "ガ":
      return "翅の模様、止まり方、触角の形、体の太さなどが識別の手がかりになります。幼虫や繭の形も参考になります。";
    case "甲虫":
      return "硬い前翅、体形、脚や触角の形、光沢や斑紋などが識別の手がかりになります。";
    case "クモ":
      return "体形、脚の長さ、腹部の模様、網の形、歩き方などが識別の手がかりになります。";
    default:
      return "体形、色、模様、大きさ、行動を組み合わせて見ると識別しやすくなります。";
  }
}

function fallbackBehavior(observation) {
  switch (observation.group) {
    case "鳥類":
    case "鳥":
      return "採食、さえずり、渡り、繁殖などの行動は季節によって変わります。観察時は鳴き声や移動の仕方も手がかりになります。";
    case "チョウ":
      return "成虫は花で吸蜜したり、日なたを飛んだりします。幼虫は決まった植物を食べることが多く、食草の近くで見つかることがあります。";
    case "ガ":
      return "夜に活動する種が多い一方、昼に見られる種もいます。幼虫は植物の葉などを食べ、成虫や繭の時期で姿が大きく変わります。";
    case "クモ":
      return "網を張って獲物を待つ種と、歩き回って狩りをする種があります。産卵や子グモの保護なども種によって異なります。";
    default:
      return "食べ物、繁殖、休む場所などは種によって異なります。詳しい生態・行動は確認中です。";
  }
}

function fallbackSimilar(observation) {
  switch (observation.group) {
    case "鳥類":
    case "鳥":
      return "近い仲間や季節によって羽色が変わる鳥と紛らわしい場合があります。大きさ、くちばし、尾、鳴き声を合わせて確認します。";
    case "チョウ":
    case "ガ":
      return "近縁種や雌雄、季節型で模様が似ることがあります。翅の表裏、斑紋の位置、食草を合わせて確認します。";
    case "クモ":
      return "同じ科のクモは姿が似ることがあります。腹部の模様、眼の並び、網の形などを確認します。";
    default:
      return "似た生き物がいる場合があります。大きさ、模様、行動、見られた環境を合わせて確認します。";
  }
}

function fallbackConservation(observation) {
  if (observation.group === "カメ") {
    return "外来種や在来種の扱いが重要になる仲間です。放流や持ち帰りはせず、地域の自然環境への影響に注意して観察します。";
  }
  return "保全上の扱いは地域や資料によって異なる場合があります。採集や移動は控え、観察場所の環境を荒らさないようにします。";
}

function sectionBeforeFirstHeading(text) {
  return text.split(/\n==/u)[0] ?? "";
}

function findSection(text, headings) {
  for (const heading of headings) {
    const pattern = new RegExp(`(^|\\n)==+\\s*[^=\\n]*${escapeRegExp(heading)}[^=\\n]*\\s*==+\\n([\\s\\S]*?)(?=\\n==+\\s*[^=]+\\s*==+\\n|$)`, "u");
    const match = text.match(pattern);
    if (match?.[2]) return match[2];
  }
  return "";
}

function cleanSection(text) {
  return normalizeText(text)
    .replace(/\n==+[^=]+==+\n/gu, " ")
    .replace(/\[[^\]]+\]/gu, "")
    .replace(/\s+/gu, " ");
}

function summarizeSentences(text, maxSentences) {
  const sentences = cleanSection(text)
    .split(/(?<=[。！？])/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 12 && !sentence.includes("脚注") && !sentence.includes("参考文献"));
  return sentences.slice(0, maxSentences).join("");
}

function extractSeasonText(text) {
  const sentences = cleanSection(text)
    .split(/(?<=[。！？])/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .filter(uniqueSentence);
  const seasonWords = /(夏鳥|冬鳥|留鳥|旅鳥|春鳥|春|夏|秋|冬|周年|通年|\d{1,2}\s*月|[一二三四五六七八九十]+月)/u;
  const observationWords = /(見られる|みられる|発生|出現|出現期|活動|渡来|飛来|越冬|冬眠|周年生息|留鳥|夏鳥|冬鳥|旅鳥|成虫|春から|夏から|秋から|冬から)/u;
  const weakWords = /(天敵|捕食|寄生|分布|学名|分類|意味する|食草|食樹|葉である|卵|産卵|営巣|巣を作|繁殖期には昼間|非繁殖期には単独|レッドデータ|絶滅|指定|保全|食害|採食|求愛ディスプレイ)/u;
  const picked = sentences
    .filter((sentence) => {
      if (!seasonWords.test(sentence)) return false;
      if (!observationWords.test(sentence)) return false;
      if (weakWords.test(sentence)) return false;
      return true;
    })
    .sort((a, b) => scoreSeasonSentence(b) - scoreSeasonSentence(a))
    .slice(0, 2);
  if (picked.length > 0) return picked.join("");
  return "";
}

function scoreSeasonSentence(sentence) {
  let score = 0;
  if (/(出現期|出現|見られる|みられる)/u.test(sentence)) score += 8;
  if (/(成虫|夏鳥|冬鳥|留鳥|旅鳥)/u.test(sentence)) score += 4;
  if (/\d{1,2}\s*[-–ー〜~－]\s*\d{1,2}\s*月/u.test(sentence)) score += 6;
  if (/\d{1,2}\s*月[^。！？]{0,20}\d{1,2}\s*月/u.test(sentence)) score += 5;
  if (/(春から秋|春.*秋|初夏|晩夏|早春)/u.test(sentence)) score += 3;
  if (/(蛹|幼虫|孵化|越冬世代)/u.test(sentence)) score -= 4;
  if (/(参考文献|ISBN|閲覧|著|発行)/u.test(sentence)) score -= 10;
  return score;
}

function uniqueSentence(sentence, index, sentences) {
  return sentences.indexOf(sentence) === index;
}

function normalizeNote(source) {
  const note = {};
  for (const field of [
    "wikipedia_url",
    "summary",
    "season",
    "habitat",
    "features",
    "behavior",
    "similar_species",
    "conservation"
  ]) {
    const value = normalizeText(source[field]);
    if (value) note[field] = value;
  }
  note.status = ["draft", "reviewed", "needs_check", "no_info"].includes(source.status)
    ? source.status
    : "draft";
  const sources = mergeSources(source.sources, []);
  if (sources.length > 0) note.sources = sources;
  note.ai_generated = source.ai_generated !== false;
  note.reviewed = source.reviewed === true || note.status === "reviewed";
  return note;
}

function writeNotes(nextNotes) {
  const sortedNotes = {};
  for (const name of [...Object.keys(nextNotes)].sort((a, b) => a.localeCompare(b, "ja"))) {
    sortedNotes[name] = normalizeNote(nextNotes[name]);
  }
  const header = [
    "# 種ページに表示する図鑑的な説明です。",
    "# 分からない項目は空欄のままにします。公開ページでは「ー」と表示します。",
    "# status は draft / reviewed / needs_check / no_info のいずれかを使います。",
    "# sources は管理用の参考URLです。公開ページには wikipedia_url のみ表示します。",
    ""
  ].join("\n");
  fs.writeFileSync(notesPath, `${header}${YAML.stringify(sortedNotes, {
    lineWidth: 0,
    nullStr: "",
    sortMapEntries: false
  })}`);
}

function mergeSources(currentSources, additionalSources) {
  const sources = [];
  const seen = new Set();
  for (const source of [...(Array.isArray(currentSources) ? currentSources : []), ...(Array.isArray(additionalSources) ? additionalSources : [])]) {
    if (!source) continue;
    const url = normalizeText(source.url ?? source);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = normalizeText(source.title);
    sources.push(title ? { title, url } : { url });
  }
  return sources;
}

function normalizeText(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
