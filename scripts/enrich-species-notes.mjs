import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import observations from "../src/data/observations.json" with { type: "json" };

const notesPath = path.join(process.cwd(), "data", "species-notes.yml");
const wikipediaApi = "https://ja.wikipedia.org/w/api.php";
const userAgent = "species-album/0.1";

const observedNames = [...new Set(observations.map((item) => item.japaneseName).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b, "ja"));
const observationByName = new Map();

for (const observation of observations) {
  if (!observationByName.has(observation.japaneseName)) {
    observationByName.set(observation.japaneseName, observation);
  }
}

const notes = loadNotes();
let addedCount = 0;
let updatedCount = 0;
let wikipediaCount = 0;
let wikipediaErrorCount = 0;

for (const name of observedNames) {
  const current = notes[name] ?? {};
  const wasMissing = !notes[name];
  const observation = observationByName.get(name);
  const next = normalizeNote({
    ...current,
    summary: current.summary || buildConservativeSummary(name, observation),
    status: current.status || inferStatus(current),
    ai_generated: current.ai_generated ?? true,
    reviewed: current.reviewed ?? false
  });

  if (!next.wikipedia_url) {
    try {
      const url = await findJapaneseWikipediaUrl(name);
      if (url) {
        next.wikipedia_url = url;
        wikipediaCount += 1;
      }
    } catch (error) {
      wikipediaErrorCount += 1;
      console.warn(`Wikipedia lookup skipped for ${name}: ${error.message}`);
    }
  }

  next.sources = mergeSources(next.sources, next.wikipedia_url ? [{ title: "Wikipedia", url: next.wikipedia_url }] : []);
  notes[name] = next;

  if (wasMissing) addedCount += 1;
  else if (JSON.stringify(current) !== JSON.stringify(next)) updatedCount += 1;
}

writeNotes(notes);

console.log(`Species notes: ${addedCount} added, ${updatedCount} updated, ${wikipediaCount} Wikipedia links added, ${wikipediaErrorCount} Wikipedia lookup errors.`);

function loadNotes() {
  if (!fs.existsSync(notesPath)) return {};
  return YAML.parse(fs.readFileSync(notesPath, "utf8")) ?? {};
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
    : inferStatus(source);

  const sources = mergeSources(source.sources ?? [], []);
  if (sources.length > 0) note.sources = sources;

  note.ai_generated = source.ai_generated !== false;
  note.reviewed = note.status === "reviewed" || source.reviewed === true;
  return note;
}

function inferStatus(note) {
  if (note.reviewed === true) return "reviewed";
  if (hasAnyNoteContent(note)) return "draft";
  return "no_info";
}

function hasAnyNoteContent(note) {
  return [
    "wikipedia_url",
    "summary",
    "season",
    "habitat",
    "features",
    "behavior",
    "similar_species",
    "conservation"
  ].some((field) => Boolean(normalizeText(note[field])));
}

function mergeSources(currentSources, additionalSources) {
  const sources = [];
  const seen = new Set();
  const current = Array.isArray(currentSources) ? currentSources : [];
  const additional = Array.isArray(additionalSources) ? additionalSources : [];
  for (const source of [...current, ...additional]) {
    if (!source) continue;
    const url = normalizeText(source.url ?? source);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = normalizeText(source.title);
    sources.push(title ? { title, url } : { url });
  }
  return sources;
}

function buildConservativeSummary(name, observation) {
  const family = normalizeClassification(observation?.family);
  const group = normalizeClassification(observation?.group);
  const category = normalizeClassification(observation?.category);
  const scientificName = normalizeText(observation?.scientificName);
  const classification = family || group || category;
  const scientific = scientificName ? `学名は ${scientificName} とされています。` : "";

  if (classification) {
    return `${name}は、${classification}に関わる生き物です。${scientific}詳しい特徴や生態は確認中です。`;
  }

  return `${name}は、このサイトで記録している生き物です。${scientific}詳しい特徴や生態は確認中です。`;
}

function normalizeClassification(value) {
  const text = normalizeText(value);
  if (!text || text === "未分類" || text === "未同定") return "";
  return text;
}

function normalizeText(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

async function findJapaneseWikipediaUrl(name) {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    redirects: "1",
    prop: "info",
    inprop: "url",
    titles: name
  });

  const response = await fetch(`${wikipediaApi}?${params}`, {
    headers: { "User-Agent": userAgent }
  });
  if (!response.ok) {
    throw new Error(`Wikipedia API request failed: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  const page = data.query?.pages?.[0];
  if (!page || page.missing || !page.fullurl) return null;
  return page.fullurl;
}
