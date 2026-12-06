import fs from "node:fs/promises";
import path from "node:path";
import {
  allowedImageExtensions,
  listImages,
  loadYamlFile,
  parseStandardFilename,
  readExif
} from "./shared.mjs";

const root = process.cwd();
const selectedDir = path.join(root, "selected");
const taxaPath = path.join(root, "data", "taxa.yml");
const taxaTodoPath = path.join(root, "data", "taxa.todo.yml");
const customTagsPath = path.join(root, "data", "custom-tags.yml");
const apply = process.argv.includes("--apply");

const taxa = {
  ...await loadYamlFile(taxaTodoPath),
  ...await loadYamlFile(taxaPath)
};
const taxonNames = Object.keys(taxa)
  .map((name) => name.normalize("NFC"))
  .sort((a, b) => b.length - a.length);
const attributeTags = await loadAttributeTags();
const files = await listImages(selectedDir);
const plans = [];
const sequenceCounters = new Map();
const existingTargets = new Set();

for (const file of files) {
  const parsed = parseStandardFilename(file);
  if (parsed) {
    const key = makeSequenceKey(parsed.rawDate, canonicalUnidentified(parsed.japaneseName));
    sequenceCounters.set(key, Math.max(sequenceCounters.get(key) ?? 0, Number(parsed.sequence)));
    existingTargets.add(path.resolve(file));
  }
}

for (const file of files) {
  const parsed = parseStandardFilename(file);
  if (parsed) {
    const japaneseName = canonicalUnidentified(parsed.japaneseName);
    const memo = parsed.memo ? parsed.memo.replaceAll("未分類", "未同定") : null;
    if (japaneseName === parsed.japaneseName && memo === parsed.memo) continue;

    const extension = path.extname(file).toLowerCase();
    const memoPart = memo ? `_${memo}` : "";
    const targetName = `${parsed.rawDate}_${japaneseName}_${parsed.sequence}${memoPart}${extension}`;
    const target = path.join(path.dirname(file), targetName);
    const uniqueTarget = await avoidCollision(target, existingTargets);
    existingTargets.add(path.resolve(uniqueTarget));
    plans.push({ file, target: uniqueTarget, japaneseName, rawDate: parsed.rawDate, sequence: parsed.sequence });
    continue;
  }

  const extension = path.extname(file).toLowerCase();
  if (!allowedImageExtensions.has(extension)) continue;

  const inferred = inferJapaneseName(path.basename(file), taxonNames, attributeTags);
  const japaneseName = canonicalUnidentified(inferred.japaneseName);
  const memoTags = inferred.memoTags;

  const exif = await readExif(file);
  const rawDate = exif.rawDate ?? await fileModifiedDate(file);
  const key = makeSequenceKey(rawDate, japaneseName);
  const sequence = String((sequenceCounters.get(key) ?? 0) + 1).padStart(2, "0");
  sequenceCounters.set(key, Number(sequence));

  const memoPart = memoTags.length > 0 ? `_${memoTags.join("_")}` : "";
  const targetName = `${rawDate}_${japaneseName}_${sequence}${memoPart}${extension}`;
  const target = path.join(path.dirname(file), targetName);
  const uniqueTarget = await avoidCollision(target, existingTargets);
  existingTargets.add(path.resolve(uniqueTarget));

  plans.push({ file, target: uniqueTarget, japaneseName, rawDate, sequence });
}

function canonicalUnidentified(value) {
  return value === "未分類" ? "未同定" : value;
}

if (plans.length === 0) {
  console.log("No files need renaming.");
  process.exit(0);
}

for (const plan of plans) {
  if (plan.error) {
    console.log(`SKIP ${path.basename(plan.file)}: ${plan.error}`);
    continue;
  }
  console.log(`${apply ? "RENAME" : "DRY"} ${path.basename(plan.file)} -> ${path.basename(plan.target)}`);
  if (apply) {
    await fs.rename(plan.file, plan.target);
  }
}

if (!apply) {
  console.log("");
  console.log("This was a dry run. Run `npm run normalize -- --apply` to rename files.");
}

async function loadAttributeTags() {
  const source = await loadYamlFile(customTagsPath);
  const tags = (source.groups ?? [])
    .flatMap((group) => group.tags ?? [])
    .map((tag) => String(tag ?? "").trim().normalize("NFC"))
    .filter(Boolean);
  return [...new Set(tags)].sort((a, b) => b.length - a.length);
}

function inferJapaneseName(filename, knownNames, attributeTags) {
  const normalized = filename.normalize("NFC");
  const matches = normalized.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆〤]+/gu) ?? [];
  const candidates = matches
    .map((value) => value.replace(/^[ー]+|[ー]+$/gu, ""))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  for (const candidate of candidates) {
    const extracted = extractAttributeTags(candidate, attributeTags);
    if (knownNames.includes(extracted.name)) {
      return {
        japaneseName: extracted.name,
        memoTags: extracted.tags
      };
    }
  }

  if (candidates[0]) {
    const extracted = extractAttributeTags(candidates[0], attributeTags);
    return {
      japaneseName: extracted.name,
      memoTags: extracted.tags
    };
  }

  return {
    japaneseName: "未同定",
    memoTags: []
  };
}

function extractAttributeTags(value, attributeTags) {
  let name = value;
  const tags = [];
  let changed = true;

  while (changed) {
    changed = false;
    for (const tag of attributeTags) {
      if (name === tag) continue;
      if (name.endsWith(tag)) {
        name = name.slice(0, -tag.length);
        tags.unshift(tag);
        changed = true;
        break;
      }
      if (name.startsWith(tag)) {
        name = name.slice(tag.length);
        tags.push(tag);
        changed = true;
        break;
      }
    }
  }

  return {
    name: name || value,
    tags: [...new Set(tags)]
  };
}

function makeSequenceKey(rawDate, japaneseName) {
  return `${rawDate}_${japaneseName}`;
}

async function fileModifiedDate(file) {
  const stat = await fs.stat(file);
  const date = stat.mtime;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

async function avoidCollision(target, reserved) {
  const parsed = path.parse(target);
  let candidate = target;
  let counter = 2;
  while (reserved.has(path.resolve(candidate)) || await exists(candidate)) {
    candidate = path.join(parsed.dir, `${parsed.name}_${counter}${parsed.ext}`);
    counter += 1;
  }
  return candidate;
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}
