import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import {
  listImages,
  loadYamlFile,
  parseStandardFilename,
  readExif
} from "./shared.mjs";
import { site } from "../src/config/site.mjs";

const root = process.cwd();
const selectedDir = path.join(root, "selected");
const taxaPath = path.join(root, "data", "taxa.yml");
const taxaTodoPath = path.join(root, "data", "taxa.todo.yml");
const customTagsPath = path.join(root, "data", "custom-tags.yml");
const locationPath = path.join(root, "data", "location.yml");
const overridesDir = path.join(root, "overrides");
const observationsPath = path.join(root, "src", "data", "observations.json");
const imageOutDir = path.join(root, "public", "images");
const cachePath = path.join(root, ".cache", "ingest-cache.json");
const metadataCacheVersion = 2;
const imageProfiles = {
  large: { width: 1440, quality: 78 },
  thumb: { width: 420, quality: 72 }
};

await fs.mkdir(path.dirname(observationsPath), { recursive: true });
await fs.mkdir(path.join(imageOutDir, "large"), { recursive: true });
await fs.mkdir(path.join(imageOutDir, "thumb"), { recursive: true });
await fs.mkdir(path.dirname(cachePath), { recursive: true });

const mainTaxa = await loadYamlFile(taxaPath);
const todoTaxa = await loadYamlFile(taxaTodoPath);
const taxa = { ...todoTaxa, ...mainTaxa };
const knownCustomTags = await loadCustomTags();
const locationConfig = await loadLocationConfig();
const homeAreaTag = `${locationConfig.default?.municipality ?? site.defaultLocation.municipality}の生き物`;
const missingTaxa = new Set();
const overrides = await loadOverrides();
const cache = await loadIngestCache();
const nextCache = {};
const files = await listImages(selectedDir);
const observations = [];
const ingestStats = {
  converted: 0,
  skippedImages: 0,
  reusedMetadata: 0,
  removedImages: 0
};

for (const file of files) {
  const parsed = parseStandardFilename(file);
  if (!parsed) {
    console.warn(`Skip: ${path.basename(file)} does not match YYYYMMDD_和名_連番_任意メモ.jpg`);
    continue;
  }

  const isUnidentified = hasFilenameMarker(parsed, ["未分類", "未同定"]);
  const taxon = taxa[parsed.japaneseName] ?? {};
  if (!isUnidentified && !taxa[parsed.japaneseName]) {
    missingTaxa.add(parsed.japaneseName);
  }
  const fileMeta = await metadataForFile(file, cache);
  nextCache[fileMeta.cacheKey] = fileMeta.cacheEntry;
  const { exif, hash } = fileMeta;
  const slugDate = parsed.date;
  const baseSlug = taxon.slug ?? makeFallbackSlug(parsed.japaneseName);
  const slug = `${slugDate.replaceAll("-", "")}-${baseSlug}-${parsed.sequence}`;
  const override = overrides[slug] ?? {};
  const date = override.date ?? exif.date ?? parsed.date;
  const japaneseName = override.japanese_name ?? parsed.japaneseName;
  const effectiveTaxon = override.japanese_name ? taxa[japaneseName] ?? {} : taxon;
  if (override.japanese_name && !isUnidentified && !taxa[japaneseName]) {
    missingTaxa.add(japaneseName);
  }
  const imageBase = `${slug}-${hash.slice(0, 8)}`;
  // データにはルート相対（先頭スラッシュなし）で保存し、表示側で base を付ける。
  const largePath = `images/large/${imageBase}.webp`;
  const thumbPath = `images/thumb/${imageBase}.webp`;

  await writeImageIfNeeded(file, path.join(imageOutDir, "large", `${imageBase}.webp`), imageProfiles.large);
  await writeImageIfNeeded(file, path.join(imageOutDir, "thumb", `${imageBase}.webp`), imageProfiles.thumb);

  const memoTags = parsed.memo ? parsed.memo.split(/[・,、_\-\s]+/u).filter(Boolean) : [];
  const memoCustomTags = memoTags.filter((tag) => knownCustomTags.has(tag));
  const otherMemoTags = memoTags.filter((tag) => !knownCustomTags.has(tag));
  const isKnownTaxon = Object.keys(effectiveTaxon).length > 0;
  // taxa.todo.yml にだけ載っている名前は未確認のままなので、同定済みにしない。
  const isTodoOnlyTaxon = !mainTaxa[japaneseName] && Boolean(todoTaxa[japaneseName]);
  const identificationStatus = effectiveTaxon.identification_status
    ?? (isUnidentified || !isKnownTaxon || isTodoOnlyTaxon ? "未同定" : "同定済み");
  const inferredTaxon = inferTaxonDefaults(japaneseName);
  const category = override.category ?? effectiveTaxon.category ?? (isUnidentified ? "未同定" : inferredTaxon.category ?? "未分類");
  const memo = override.memo === undefined ? parsed.memo : override.memo;
  const inferredCategoryGroup = !effectiveTaxon.category && (isUnidentified || inferredTaxon.category)
    ? isUnidentified ? "未同定" : inferredTaxon.group
    : null;
  const group = canonicalUnidentified(override.group === undefined ? inferredCategoryGroup ?? effectiveTaxon.group ?? inferredTaxon.group : override.group);
  const family = override.family === undefined ? effectiveTaxon.family : override.family;
  const scientificName = override.scientific_name === undefined
    ? effectiveTaxon.scientific_name
    : override.scientific_name;
  const location = resolveLocation(override, exif.gps);
  const area = location?.municipality ?? location?.label ?? "生息地記録なし";
  const effectiveIdentificationStatus = canonicalUnidentified(override.identification_status ?? identificationStatus);
  const customTags = unique([
    ...memoCustomTags,
    ...(override.customTags ?? [])
  ]);
  const tags = unique([
    homeAreaTag,
    category,
    group,
    family,
    japaneseName,
    isUnidentified || effectiveIdentificationStatus === "未同定" ? "未同定" : undefined,
    ...(effectiveTaxon.tags ?? []),
    ...(inferredTaxon.tags ?? []),
    ...(override.tags ?? []),
    ...customTags,
    ...otherMemoTags
  ]);

  observations.push({
    slug,
    title: japaneseName,
    japaneseName,
    scientificName: scientificName ?? null,
    category,
    group: group ?? null,
    family: family ?? null,
    identificationStatus: effectiveIdentificationStatus,
    date,
    area,
    location,
    sequence: Number(parsed.sequence),
    memo: memo ?? null,
    caption: override.caption ?? makeCaption(japaneseName, memo, location?.municipality),
    featured: override.featured === true,
    archived: override.archived === true,
    customTags,
    tags,
    image: {
      large: largePath,
      thumb: thumbPath,
      width: exif.width,
      height: exif.height
    },
    camera: exif.camera,
    source: {
      filename: path.basename(file),
      exifDateTime: exif.dateTime
    }
  });
}

observations.sort((a, b) => {
  const byDate = b.date.localeCompare(a.date);
  if (byDate !== 0) return byDate;
  const byName = a.japaneseName.localeCompare(b.japaneseName, "ja");
  if (byName !== 0) return byName;
  return a.sequence - b.sequence;
});

await fs.writeFile(observationsPath, `${JSON.stringify(observations, null, 2)}\n`);
await writeIngestCache(nextCache);
await removeUnusedImages(observations);
await writeMissingTaxa(missingTaxa, mainTaxa, todoTaxa);
console.log(`Generated ${observations.length} observations.`);
console.log(`Images: converted ${ingestStats.converted}, skipped ${ingestStats.skippedImages}, removed ${ingestStats.removedImages}. Metadata cache reused ${ingestStats.reusedMetadata}.`);

async function loadOverrides() {
  try {
    const entries = await fs.readdir(overridesDir, { withFileTypes: true });
    const result = {};
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".yml")) continue;
      const slug = path.basename(entry.name, ".yml");
      result[slug] = await loadYamlFile(path.join(overridesDir, entry.name));
    }
    return result;
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

function canonicalUnidentified(value) {
  return value === "未分類" ? "未同定" : value;
}

async function loadCustomTags() {
  const source = await loadYamlFile(customTagsPath);
  return new Set((source.groups ?? [])
    .flatMap((group) => group.tags ?? [])
    .map((tag) => String(tag ?? "").trim().normalize("NFC"))
    .filter(Boolean));
}

async function loadLocationConfig() {
  const source = await loadYamlFile(locationPath, {});
  return {
    // data/location.yml に default が無い場合は src/config/site.mjs の既定の観察地を使う
    default: normalizeLocationSource(source.default) ?? normalizeLocationSource({
      country_code: site.defaultLocation.countryCode,
      country: site.defaultLocation.country,
      region: site.defaultLocation.region,
      municipality: site.defaultLocation.municipality,
      latitude: site.defaultLocation.latitude,
      longitude: site.defaultLocation.longitude,
      zoom: site.defaultLocation.zoom
    }),
    gpsPlaces: Array.isArray(source.gps_places)
      ? source.gps_places.map(normalizeGpsPlace).filter(Boolean)
      : []
  };
}

function normalizeGpsPlace(place) {
  const location = normalizeLocationSource(place);
  const bounds = place?.bounds;
  if (!location || !bounds) return null;
  const normalizedBounds = {
    north: Number(bounds.north),
    south: Number(bounds.south),
    east: Number(bounds.east),
    west: Number(bounds.west)
  };
  if (!Object.values(normalizedBounds).every(Number.isFinite)) return null;
  return { ...location, bounds: normalizedBounds };
}

function normalizeLocationSource(source) {
  if (!source || typeof source !== "object") return null;
  const latitude = Number(source.latitude);
  const longitude = Number(source.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return {
    country_code: source.country_code ?? source.countryCode ?? null,
    country: source.country ?? null,
    region: source.region ?? null,
    municipality: source.municipality ?? null,
    label: source.label ?? null,
    latitude,
    longitude,
    zoom: source.zoom ?? null
  };
}

async function loadIngestCache() {
  try {
    return JSON.parse(await fs.readFile(cachePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function writeIngestCache(value) {
  await fs.writeFile(cachePath, `${JSON.stringify(value, null, 2)}\n`);
}

async function removeUnusedImages(observations) {
  const usedPaths = new Set(observations.flatMap((item) => [
    imageUrlToFilePath(item.image.large),
    imageUrlToFilePath(item.image.thumb)
  ]));

  for (const size of ["large", "thumb"]) {
    const dir = path.join(imageOutDir, size);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".webp")) continue;
      const filePath = path.join(dir, entry.name);
      if (usedPaths.has(filePath)) continue;
      await fs.unlink(filePath);
      ingestStats.removedImages += 1;
    }
  }
}

function imageUrlToFilePath(value) {
  // パス形式は "/images/..." （旧形式）と "images/..." （新形式）の両方を受ける。
  return path.join(root, "public", value.replace(/^\//, ""));
}

async function metadataForFile(file, cache) {
  const stat = await fs.stat(file);
  const cacheKey = path.relative(selectedDir, file);
  const cached = cache[cacheKey];
  if (cached && cached.version === metadataCacheVersion && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    ingestStats.reusedMetadata += 1;
    return {
      cacheKey,
      cacheEntry: cached,
      hash: cached.hash,
      exif: cached.exif
    };
  }

  const [hash, exif] = await Promise.all([
    fileHash(file),
    readExif(file)
  ]);
  const cacheEntry = {
    version: metadataCacheVersion,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    hash,
    exif
  };
  return { cacheKey, cacheEntry, hash, exif };
}

async function writeMissingTaxa(names, mainTaxa, todoTaxa) {
  const additions = [...names]
    .filter((name) => !mainTaxa[name] && !todoTaxa[name])
    .sort((a, b) => a.localeCompare(b, "ja"));

  const nextTodoTaxa = structuredClone(todoTaxa);
  for (const name of additions) {
    const inferredTaxon = inferTaxonDefaults(name);
    nextTodoTaxa[name] = {
      slug: makeFallbackSlug(name),
      scientific_name: null,
      category: inferredTaxon.category ?? null,
      group: inferredTaxon.group,
      family: null,
      identification_status: "未同定",
      tags: inferredTaxon.tags
    };
  }

  for (const [name, value] of Object.entries(nextTodoTaxa)) {
    const inferredTaxon = inferTaxonDefaults(name);
    if (!value.group && inferredTaxon.group) value.group = inferredTaxon.group;
    if ((!value.tags || value.tags.length === 0) && inferredTaxon.tags.length > 0) {
      value.tags = inferredTaxon.tags;
    }
  }

  if (additions.length === 0 && JSON.stringify(nextTodoTaxa) === JSON.stringify(todoTaxa)) return;

  const header = [
    "# npm run ingest が自動追加した未確認の生き物です。",
    "# group, family, scientific_name, tags を確認して、確定したら data/taxa.yml に移してください。",
    ""
  ].join("\n");
  const body = Object.entries(nextTodoTaxa)
    .sort(([a], [b]) => a.localeCompare(b, "ja"))
    .map(([name, value]) => `${name}:\n${formatTaxonTodo(value)}`)
    .join("\n");

  await fs.writeFile(taxaTodoPath, `${header}${body}\n`);
  console.warn(`Added ${additions.length} unknown taxa to data/taxa.todo.yml.`);
}

function formatTaxonTodo(value) {
  const lines = [
    `  slug: ${value.slug}`,
    `  scientific_name: ${value.scientific_name ?? ""}`,
    `  category: ${value.category ?? ""}`,
    `  group: ${value.group ?? ""}`,
    `  family: ${value.family ?? ""}`,
    `  identification_status: ${value.identification_status ?? "未同定"}`,
    "  tags:"
  ];
  for (const tag of value.tags ?? []) {
    lines.push(`    - ${tag}`);
  }
  return lines.join("\n");
}

function inferTaxonDefaults(name) {
  const normalized = name.normalize("NFC");
  const mammalNames = new Set([
    "アカネズミ",
    "アブラコウモリ",
    "イタチ",
    "イノシシ",
    "キツネ",
    "コウモリ",
    "シカ",
    "タヌキ",
    "テン",
    "ニホンザル",
    "ネズミ",
    "ハクビシン",
    "ムササビ",
    "モグラ",
    "リス"
  ]);
  if (mammalNames.has(normalized) || /コウモリ/u.test(normalized)) {
    return { category: "哺乳類", group: "哺乳類", tags: ["哺乳類"] };
  }

  const birdNames = new Set([
    "アオゲラ",
    "アオサギ",
    "アオジ",
    "アオシギ",
    "アオバズク",
    "アカアシシギ",
    "アカエリカイツブリ",
    "アカゲラ",
    "アカショウビン",
    "アカハラ",
    "イカル",
    "イカルチドリ",
    "ウグイス",
    "ウズラ",
    "ウズラシギ",
    "ウソ",
    "エナガ",
    "エリマキシギ",
    "オオアカゲラ",
    "オオアジサシ",
    "オオコノハズク",
    "オオジシギ",
    "オオセッカ",
    "オオソリハシシギ",
    "オオタカ",
    "オオハシシギ",
    "オオバン",
    "オオルリ",
    "オグロシギ",
    "オシドリ",
    "オジロトウネン",
    "オバシギ",
    "カイツブリ",
    "カケス",
    "カッコウ",
    "カモ",
    "カラシラサギ",
    "カラス",
    "カラフトアオアシシギ",
    "カルガモ",
    "カワアイサ",
    "カワウ",
    "カワガラス",
    "カワセミ",
    "カワラヒワ",
    "カンムリカイツブリ",
    "カシラダカ",
    "キジ",
    "キジバト",
    "キセキレイ",
    "キバシリ",
    "キビタキ",
    "キリアイ",
    "クイナ",
    "クマタカ",
    "クロガモ",
    "クロサギ",
    "クロツラヘラサギ",
    "ケリ",
    "コアジサシ",
    "コオバシギ",
    "コゲラ",
    "コサメビタキ",
    "コシャクシギ",
    "コジュケイ",
    "コジュリン",
    "コノハズク",
    "コマドリ",
    "コミミズク",
    "コルリ",
    "サシバ",
    "サンカノゴイ",
    "サンコウチョウ",
    "サンショウクイ",
    "シジュウカラ",
    "シノリガモ",
    "シベリアオオハシシギ",
    "ジュウイチ",
    "ジョウビタキ",
    "シロチドリ",
    "シロハラ",
    "ズグロカモメ",
    "スズメ",
    "セイタカシギ",
    "セキレイ",
    "セグロセキレイ",
    "センダイムシクイ",
    "ダイサギ",
    "ダイシャクシギ",
    "ダイゼン",
    "タカブシギ",
    "タマシギ",
    "チュウヒ",
    "ツグミ",
    "ツツドリ",
    "ツバメ",
    "ツバメチドリ",
    "ツミ",
    "ツルシギ",
    "トビ",
    "トモエガモ",
    "トラツグミ",
    "ノジコ",
    "ノスリ",
    "ハイイロチュウヒ",
    "ハクセキレイ",
    "ハチクマ",
    "ハト",
    "ハマシギ",
    "ハヤブサ",
    "バン",
    "ヒクイナ",
    "ヒメウ",
    "ヒヨドリ",
    "ビロードキンクロ",
    "ビンズイ",
    "フクロウ",
    "ブッポウソウ",
    "ベニマシコ",
    "ヘラシギ",
    "ホウロクシギ",
    "ホオアカ",
    "ホオジロ",
    "ホシハグロ",
    "ホシハジロ",
    "ホトトギス",
    "マガモ",
    "マヒワ",
    "マミジロ",
    "ミサゴ",
    "ミゾゴイ",
    "ミソサザイ",
    "ミミカイツブリ",
    "ミユビシギ",
    "ムクドリ",
    "メジロ",
    "メリケンキアシシギ",
    "モズ",
    "ヤイロチョウ",
    "ヤブサメ",
    "ヤマガラ",
    "ヤマシギ",
    "ヤマセミ",
    "ヨシゴイ",
    "ヨタカ",
    "ルリビタキ"
  ]);
  if (/(スズメガ|スズメ)$/u.test(normalized) && normalized !== "スズメ") {
    return { category: "昆虫", group: "ガ", tags: ["ガ"] };
  }
  if (/カワゲラ$/u.test(normalized)) {
    return { category: "昆虫", group: "カワゲラ", tags: ["カワゲラ"] };
  }
  const birdNamePatterns = [
    /(サギ|シギ|チドリ|カモメ|アジサシ|セキレイ|ヒタキ|ツグミ|ムシクイ|ホオジロ|カワセミ|ウグイス|メジロ|モズ|ヒヨドリ|スズメ|ツバメ|カラス|ガラス|ハト|バト|タカ|ワシ|フクロウ|ズク|キツツキ|ゲラ|カモ|ガモ|カイツブリ|クイナ|バン)(?:オス|メス|オスメス)?$/u
  ];
  if (birdNames.has(normalized) || birdNamePatterns.some((pattern) => pattern.test(normalized))) {
    return { category: "鳥類", group: "鳥類", tags: ["鳥類"] };
  }

  const fishNames = new Set([
    "アブラハヤ",
    "オイカワ",
    "カダヤシ",
    "カマツカ",
    "ギンブナ",
    "コイ",
    "ドジョウ",
    "ナマズ",
    "フナ",
    "ブラックバス",
    "ブルーギル",
    "メダカ",
    "モツゴ",
    "ヨシノボリ"
  ]);
  if (fishNames.has(normalized)) {
    return { category: "魚類", group: "魚", tags: ["魚"] };
  }

  const reptileNames = new Set([
    "アオダイショウ",
    "アカウミガメ",
    "クサガメ",
    "シマヘビ",
    "ジムグリ",
    "シロマダラ",
    "スッポン",
    "タカチホヘビ",
    "ニホンイシガメ",
    "ニホンカナヘビ",
    "ニホンスッポン",
    "ニホントカゲ",
    "ニホンマムシ",
    "ニホンヤモリ",
    "ヒバカリ",
    "ミシシッピアカミミガメ",
    "ヤマカガシ",
    "ヤモリ"
  ]);
  if (reptileNames.has(normalized)) {
    if (/(カメ|ガメ|スッポン)/u.test(normalized)) {
      return { category: "爬虫類", group: "カメ", tags: ["カメ"] };
    }
    if (/(ヘビ|(?:^|ニホン)マムシ$|ヤマカガシ|ジムグリ|ヒバカリ|シロマダラ)/u.test(normalized)) {
      return { category: "爬虫類", group: "ヘビ", tags: ["ヘビ"] };
    }
    return { category: "爬虫類", group: "トカゲ", tags: ["トカゲ"] };
  }

  const amphibianNames = new Set([
    "アカイシサンショウウオ",
    "アカハライモリ",
    "アカハライモリ渥美種族",
    "アカハライモリ中間種族",
    "アズマヒキガエル",
    "ウシガエル",
    "オオサンショウウオ",
    "カジカガエル",
    "シュレーゲルアオガエル",
    "タゴガエル",
    "ツチガエル",
    "トノサマガエル",
    "ナガレタゴガエル",
    "ナゴヤダルマガエル",
    "ニホンアカガエル",
    "ニホンアマガエル",
    "ヌマガエル",
    "ハコネサンショウウオ",
    "ヒガシヒダサンショウウオ",
    "ヒダサンショウウオ",
    "マホロバサンショウウオ",
    "ミカワサンショウウオ",
    "モリアオガエル",
    "ヤマアカガエル",
    "ヤマトサンショウウオ"
  ]);
  if (amphibianNames.has(normalized)) {
    if (/(サンショウウオ|イモリ)/u.test(normalized)) {
      return { category: "両生類", group: "サンショウウオ", tags: ["サンショウウオ"] };
    }
    return { category: "両生類", group: "カエル", tags: ["カエル"] };
  }

  const molluskNames = new Set([
    "カワニナ",
    "シジミ",
    "タニシ",
    "マシジミ"
  ]);
  if (molluskNames.has(normalized)) {
    if (/(カタツムリ|デンデンムシ|マイマイ|キセルガイ)/u.test(normalized)) {
      return { category: "軟体動物", group: "カタツムリ", tags: ["カタツムリ"] };
    }
    if (/ナメクジ/u.test(normalized)) {
      return { category: "軟体動物", group: "ナメクジ", tags: ["ナメクジ"] };
    }
    if (/(シジミ|二枚貝)/u.test(normalized)) {
      return { category: "軟体動物", group: "二枚貝", tags: ["二枚貝"] };
    }
    return { category: "軟体動物", group: "巻貝", tags: ["巻貝"] };
  }

  const rules = [
    { pattern: /(ヨコバイ|カメムシ|ウンカ|セミ|クマゼミ|アブラムシ|サシガメ|ハゴロモ)/u, group: "カメムシ", category: "昆虫" },
    { pattern: /(?:クモ|グモ|ハエトリ|ノミダマシ|フンダマシ)$/u, group: "クモ", category: "クモ" },
    { pattern: /(ザトウムシ)/u, group: "ザトウムシ", category: "クモ" },
    { pattern: /(ダニ|マダニ)/u, group: "ダニ", category: "クモ" },
    { pattern: /(カメ|ガメ|スッポン)/u, group: "カメ", category: "爬虫類" },
    { pattern: /(トカゲ|カナヘビ|ヤモリ)/u, group: "トカゲ", category: "爬虫類" },
    { pattern: /(ヘビ|(?:^|ニホン)マムシ$|ヤマカガシ|ジムグリ|ヒバカリ|シロマダラ)/u, group: "ヘビ", category: "爬虫類" },
    { pattern: /(カエル|ガエル)/u, group: "カエル", category: "両生類" },
    { pattern: /(イモリ|サンショウウオ)/u, group: "サンショウウオ", category: "両生類" },
    { pattern: /(チョウ|シジミ|シジメ|ジャノメ|タテハ|アゲハ|セセリ|ヒョウモン|イチモンジ)/u, group: "チョウ", category: "昆虫" },
    { pattern: /(スズメガ|スズメ$|ホソバ|シャク|メイガ|ヤガ|ミノムシ|ヒトリガ|キンモンガ)/u, group: "ガ", category: "昆虫" },
    { pattern: /(トンボ|サナエ|ヤンマ|イトトンボ|カワトンボ)/u, group: "トンボ", category: "昆虫" },
    { pattern: /(カワゲラ)/u, group: "カワゲラ", category: "昆虫" },
    { pattern: /(バッタ|キリギリス|コオロギ|ケラ|イナゴ)/u, group: "バッタ", category: "昆虫" },
    { pattern: /(カマキリ)/u, group: "カマキリ", category: "昆虫" },
    { pattern: /(ハサミムシ)/u, group: "ハサミムシ", category: "昆虫" },
    { pattern: /(カツオブシムシ|ゴミムシダマシ|タマムシ|コガネ|ハムシ|カミキリ|ゾウムシ|テントウ|オサムシ|ハンミョウ|チョッキリ|オトシブミ|ハナムグリ|甲虫)/u, group: "甲虫", category: "昆虫" },
    { pattern: /(ハチ|バチ|チュウレンジ|ハナバチ|アシナガバチ|コハナバチ|マルハナバチ)/u, group: "ハチ", category: "昆虫" },
    { pattern: /(アブ|ハエ|バエ|ヤセバエ|ヒラタアブ|ガガンボ|ムシヒキ)/u, group: "ハエ・アブ", category: "昆虫" },
    { pattern: /(アリ)/u, group: "アリ", category: "昆虫" },
    { pattern: /(エビ|カニ|ザリガニ|ヨコエビ)/u, group: "エビ・カニ", category: "甲殻類" },
    { pattern: /(ワラジムシ|ダンゴムシ|フナムシ)/u, group: "ワラジムシ・ダンゴムシ", category: "甲殻類" },
    { pattern: /(ムカデ|(?:^|[^ヒ])ゲジ)/u, group: "ムカデ", category: "多足類" },
    { pattern: /(ヤスデ)/u, group: "ヤスデ", category: "多足類" },
    { pattern: /(カタツムリ|デンデンムシ|マイマイ|キセルガイ)/u, group: "カタツムリ", category: "軟体動物" },
    { pattern: /(ナメクジ)/u, group: "ナメクジ", category: "軟体動物" },
    { pattern: /(シジミ|二枚貝)/u, group: "二枚貝", category: "軟体動物" },
    { pattern: /(タニシ|カワニナ|巻貝|貝)/u, group: "巻貝", category: "軟体動物" },
    { pattern: /(ミミズ|イトミミズ)/u, group: "ミミズ", category: "環形動物" },
    { pattern: /(ヒル)/u, group: "ヒル", category: "環形動物" },
    { pattern: /(プラナリア|コウガイビル)/u, group: "扁形動物", category: "扁形動物" }
  ];
  const matched = rules.find((rule) => rule.pattern.test(normalized));
  if (!matched) return { group: null, tags: [] };
  return {
    category: matched.category,
    group: matched.group,
    tags: [matched.group]
  };
}

async function writeImageIfNeeded(input, output, profile) {
  if (await generatedImageMatchesProfile(output, profile)) {
    ingestStats.skippedImages += 1;
    return;
  }
  ingestStats.converted += 1;
  await sharp(input, { limitInputPixels: false })
    .rotate()
    .resize({ width: profile.width, height: profile.width, fit: "inside", withoutEnlargement: true })
    .webp({ quality: profile.quality })
    .toFile(output);
}

async function generatedImageMatchesProfile(file, profile) {
  try {
    const metadata = await sharp(file, { limitInputPixels: false }).metadata();
    const longestSide = Math.max(metadata.width ?? 0, metadata.height ?? 0);
    return longestSide > 0 && longestSide <= profile.width;
  } catch {
    return false;
  }
}

async function fileHash(file) {
  const buffer = await fs.readFile(file);
  return crypto.createHash("sha1").update(buffer).digest("hex");
}

function makeCaption(name, memo, municipality) {
  const place = municipality ?? site.defaultLocation.municipality;
  if (!memo) return `${place}で観察した${name}。`;
  return `${place}で観察した${name}。${memo}の記録。`;
}

function resolveLocation(override, gps) {
  if (Object.hasOwn(override, "location")) {
    return buildLocation(override.location, "manual");
  }

  const gpsPlace = gps ? locationConfig.gpsPlaces.find((place) => containsGps(place.bounds, gps)) : null;
  if (gpsPlace) return buildLocation(gpsPlace, "gps");

  return buildLocation(locationConfig.default, "default");
}

function containsGps(bounds, gps) {
  return gps.latitude <= bounds.north
    && gps.latitude >= bounds.south
    && gps.longitude <= bounds.east
    && gps.longitude >= bounds.west;
}

function buildLocation(locationSource, sourceType) {
  if (locationSource === null || locationSource === false) return null;
  const source = typeof locationSource === "object" && locationSource !== null
    ? locationSource
    : locationConfig.default ?? {};
  const location = {
    ...(locationConfig.default ?? {}),
    ...source
  };
  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);
  const defaultZoom = Number(locationConfig.default?.zoom ?? 7);
  const zoom = Number(location.zoom ?? defaultZoom);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  const label = [
    location.country,
    location.region,
    location.municipality
  ].filter(Boolean).join(" ");

  return {
    countryCode: location.country_code ?? location.countryCode ?? null,
    country: location.country ?? null,
    region: location.region ?? null,
    municipality: location.municipality ?? null,
    label: location.label ?? label,
    latitude,
    longitude,
    zoom: Number.isFinite(zoom) ? Math.max(1, Math.min(18, Math.round(zoom))) : defaultZoom,
    precision: "municipality",
    source: sourceType
  };
}

function hasFilenameMarker(parsed, markers) {
  return [parsed.japaneseName, parsed.memo]
    .some((value) => markers.some((marker) => value?.includes(marker)));
}

function makeFallbackSlug(value) {
  return crypto.createHash("sha1").update(value).digest("hex").slice(0, 10);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}
