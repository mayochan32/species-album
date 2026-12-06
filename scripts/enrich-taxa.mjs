import fs from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { loadYamlFile } from "./shared.mjs";

const root = process.cwd();
const taxaTodoPath = path.join(root, "data", "taxa.todo.yml");
const dryRun = process.argv.includes("--dry-run");

const taxaTodo = await loadYamlFile(taxaTodoPath);
const names = Object.keys(taxaTodo).sort((a, b) => a.localeCompare(b, "ja"));
let changed = false;

for (const name of names) {
  const taxon = taxaTodo[name] ?? {};
  if (taxon.scientific_name) continue;

  const match = await findGbifMatch(name);
  if (!match) {
    console.log(`NO MATCH ${name}`);
    continue;
  }

  taxon.scientific_name = match.canonicalName;
  taxon.gbif_key = match.key;
  taxon.gbif_scientific_name = match.scientificName;
  taxon.gbif_family = match.family ?? null;
  taxon.gbif_source = "GBIF Species API";
  taxaTodo[name] = taxon;
  changed = true;
  console.log(`MATCH ${name} -> ${match.canonicalName}`);
}

if (!changed) {
  console.log("No taxa were enriched.");
  process.exit(0);
}

if (dryRun) {
  console.log("");
  console.log("This was a dry run. Run `npm run enrich-taxa` without `-- --dry-run` to update data/taxa.todo.yml.");
  process.exit(0);
}

await writeTaxaTodo(taxaTodo);

async function findGbifMatch(name) {
  const url = new URL("https://api.gbif.org/v1/species/search");
  url.searchParams.set("q", name);
  url.searchParams.set("qField", "VERNACULAR");
  url.searchParams.set("rank", "SPECIES");
  url.searchParams.set("limit", "10");

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GBIF request failed for ${name}: ${response.status} ${response.statusText}`);
  }

  const json = await response.json();
  const matches = (json.results ?? [])
    .filter((item) => item.rank === "SPECIES")
    .filter((item) => item.taxonomicStatus === "ACCEPTED" || !item.taxonomicStatus)
    .filter((item) => item.canonicalName && item.scientificName);

  const unique = [];
  const seen = new Set();
  for (const match of matches) {
    if (seen.has(match.canonicalName)) continue;
    seen.add(match.canonicalName);
    unique.push(match);
  }

  if (unique.length !== 1) {
    if (unique.length > 1) {
      console.log(`AMBIGUOUS ${name}: ${unique.map((item) => item.canonicalName).join(", ")}`);
    }
    return null;
  }

  return unique[0];
}

async function writeTaxaTodo(taxaTodo) {
  const header = [
    "# npm run ingest が自動追加した未確認の生き物です。",
    "# group, family, scientific_name, tags を確認して、確定したら data/taxa.yml に移してください。",
    "# scientific_name は npm run enrich-taxa でGBIF Species APIから補完できます。",
    ""
  ].join("\n");

  const body = Object.entries(taxaTodo)
    .sort(([a], [b]) => a.localeCompare(b, "ja"))
    .map(([name, value]) => `${name}:\n${formatTaxon(value)}`)
    .join("\n");

  await fs.writeFile(taxaTodoPath, `${header}${body}\n`);
}

function formatTaxon(value) {
  const lines = [
    `  slug: ${value.slug}`,
    `  scientific_name: ${value.scientific_name ?? ""}`,
    `  group: ${value.group ?? ""}`,
    `  family: ${value.family ?? ""}`,
    "  tags:"
  ];
  for (const tag of value.tags ?? []) {
    lines.push(`    - ${tag}`);
  }
  if (value.gbif_key) lines.push(`  gbif_key: ${value.gbif_key}`);
  if (value.gbif_scientific_name) lines.push(`  gbif_scientific_name: ${value.gbif_scientific_name}`);
  if (value.gbif_family) lines.push(`  gbif_family: ${value.gbif_family}`);
  if (value.gbif_source) lines.push(`  gbif_source: ${value.gbif_source}`);
  return lines.join("\n");
}
