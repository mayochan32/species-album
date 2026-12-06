import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import observations from "../src/data/observations.json" with { type: "json" };

const notesPath = path.join(process.cwd(), "data", "species-notes.yml");
const wikipediaApi = "https://ja.wikipedia.org/w/api.php";
const userAgent = "species-album/0.1";

const names = [...new Set(observations.map((item) => item.japaneseName).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b, "ja"));

const notes = loadNotes();
let foundCount = 0;
let missingCount = 0;

for (const name of names) {
  if (notes[name]?.wikipedia_url) {
    foundCount += 1;
    continue;
  }

  const url = await findJapaneseWikipediaUrl(name);
  if (url) {
    notes[name] = {
      wikipedia_url: url,
      ...(notes[name] ?? {})
    };
    foundCount += 1;
    console.log(`found: ${name} -> ${url}`);
  } else {
    missingCount += 1;
    console.log(`missing: ${name}`);
  }
}

writeNotes(notes);
console.log(`Wikipedia links: ${foundCount} found, ${missingCount} missing`);

function loadNotes() {
  if (!fs.existsSync(notesPath)) return {};
  return YAML.parse(fs.readFileSync(notesPath, "utf8")) ?? {};
}

function writeNotes(nextNotes) {
  const sortedNotes = {};
  for (const name of [...new Set([...Object.keys(nextNotes), ...names])].sort((a, b) => a.localeCompare(b, "ja"))) {
    if (nextNotes[name]) sortedNotes[name] = nextNotes[name];
  }

  const body = YAML.stringify(sortedNotes, {
    lineWidth: 0,
    nullStr: "",
    sortMapEntries: false
  });
  const header = [
    "# 種ページに表示する図鑑的な説明です。",
    "# 分からない項目は空欄のままにします。空欄の項目はページに表示されません。",
    "# wikipedia_url は日本語版Wikipediaに該当ページがある場合だけ設定します。",
    ""
  ].join("\n");
  fs.writeFileSync(notesPath, `${header}${body}`);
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
