import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import observations from "../src/data/observations.json" with { type: "json" };

const notesPath = path.join(process.cwd(), "data", "species-notes.yml");

const notes = fs.existsSync(notesPath)
  ? YAML.parse(fs.readFileSync(notesPath, "utf8")) ?? {}
  : {};
const observationsByName = new Map();

for (const observation of observations) {
  if (!observationsByName.has(observation.japaneseName)) {
    observationsByName.set(observation.japaneseName, observation);
  }
}

for (const [name, observation] of [...observationsByName.entries()].sort(([a], [b]) => a.localeCompare(b, "ja"))) {
  const current = notes[name] ?? {};
  notes[name] = {
    ...current,
    summary: current.summary || buildConservativeSummary(name, observation),
    ai_generated: current.ai_generated ?? true,
    reviewed: current.reviewed ?? false
  };
}

const sortedNotes = {};
for (const name of [...Object.keys(notes)].sort((a, b) => a.localeCompare(b, "ja"))) {
  sortedNotes[name] = notes[name];
}

const header = [
  "# 種ページに表示する図鑑的な説明です。",
  "# 分からない項目は空欄のままにします。公開ページでは「ー」と表示されます。",
  "# wikipedia_url は日本語版Wikipediaに該当ページがある場合だけ設定します。",
  ""
].join("\n");

fs.writeFileSync(notesPath, `${header}${YAML.stringify(sortedNotes, {
  lineWidth: 0,
  nullStr: "",
  sortMapEntries: false
})}`);

console.log(`Backfilled species notes for ${observationsByName.size} observed names.`);

function buildConservativeSummary(name, observation) {
  const family = normalizeText(observation.family);
  const group = normalizeText(observation.group);
  const category = normalizeText(observation.category);
  const scientificName = normalizeText(observation.scientificName);

  const classification = family || group || category;
  const scientific = scientificName ? `学名は ${scientificName} とされています。` : "";

  if (classification) {
    return `${name}は、${classification}に関わる生き物です。${scientific}詳しい特徴や生態は確認中です。`;
  }

  return `${name}は、このサイトで記録している生き物です。${scientific}詳しい特徴や生態は確認中です。`;
}

function normalizeText(value) {
  if (!value || value === "未分類" || value === "未同定") return "";
  return String(value).trim();
}
