import fs from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import {
  listImages,
  loadYamlFile,
  parseStandardFilename
} from "./shared.mjs";

const root = process.cwd();
const selectedDir = path.join(root, "selected");
const warningsPath = path.join(root, "data", "name-warnings.yml");
const dryRun = process.argv.includes("--dry-run");

const review = await loadYamlFile(warningsPath, { ignored_pairs: [], warnings: [] });
const warnings = review.warnings ?? [];
const ignoredPairs = new Set(review.ignored_pairs ?? []);
const files = await listImages(selectedDir);
const filesByName = new Map();
const reserved = new Set(files.map((file) => path.resolve(file)));

for (const file of files) {
  const parsed = parseStandardFilename(file);
  if (!parsed) continue;
  if (!filesByName.has(parsed.japaneseName)) filesByName.set(parsed.japaneseName, []);
  filesByName.get(parsed.japaneseName).push({ file, parsed });
}

const plans = [];
let changedReview = false;

for (const warning of warnings) {
  if (warning.status === "ignored") {
    if (warning.pair_key && !ignoredPairs.has(warning.pair_key)) {
      ignoredPairs.add(warning.pair_key);
      changedReview = true;
    }
    continue;
  }

  if (warning.status !== "confirmed") continue;
  const chosenName = warning.chosen_name ?? warning.suggested_name;
  if (!chosenName) {
    console.warn(`Skip ${warning.pair_key}: chosen_name is empty.`);
    continue;
  }

  for (const name of warning.names ?? []) {
    if (name === chosenName) continue;
    for (const entry of filesByName.get(name) ?? []) {
      plans.push(await makeRenamePlan(entry.file, entry.parsed, chosenName, reserved));
    }
  }
}

if (plans.length === 0) {
  console.log("No confirmed name fixes to apply.");
  if (changedReview) await writeReview(review, ignoredPairs);
  process.exit(0);
}

for (const plan of plans) {
  console.log(`${dryRun ? "DRY" : "RENAME"} ${path.relative(root, plan.file)} -> ${path.relative(root, plan.target)}`);
  if (!dryRun) {
    await fs.rename(plan.file, plan.target);
  }
}

if (changedReview && !dryRun) {
  await writeReview(review, ignoredPairs);
}

if (dryRun) {
  console.log("");
  console.log("This was a dry run. Run `npm run apply-name-fixes` without `-- --dry-run` to rename files.");
} else {
  console.log("");
  console.log("Name fixes applied. Run `npm run ingest` to regenerate observations.");
}

async function makeRenamePlan(file, parsed, chosenName, reserved) {
  const extension = path.extname(file);
  let sequence = parsed.sequence;
  let target = path.join(path.dirname(file), buildFilename(parsed.rawDate, chosenName, sequence, parsed.memo, extension));
  reserved.delete(path.resolve(file));
  while (reserved.has(path.resolve(target)) || await exists(target)) {
    sequence = String(Number(sequence) + 1).padStart(sequence.length, "0");
    target = path.join(path.dirname(file), buildFilename(parsed.rawDate, chosenName, sequence, parsed.memo, extension));
  }
  reserved.add(path.resolve(target));
  return { file, target };
}

function buildFilename(rawDate, name, sequence, memo, extension) {
  return `${rawDate}_${name}_${sequence}${memo ? `_${memo}` : ""}${extension}`;
}

async function writeReview(review, ignoredPairs) {
  review.ignored_pairs = [...ignoredPairs].sort();
  await fs.writeFile(warningsPath, `${YAML.stringify(review, { lineWidth: 0 })}`);
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}
