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
const taxaPath = path.join(root, "data", "taxa.yml");
const taxaTodoPath = path.join(root, "data", "taxa.todo.yml");
const warningsPath = path.join(root, "data", "name-warnings.yml");

const mainTaxa = await loadYamlFile(taxaPath);
const todoTaxa = await loadYamlFile(taxaTodoPath);
const previousWarnings = await loadYamlFile(warningsPath, { ignored_pairs: [], warnings: [] });
const ignoredPairs = new Set((previousWarnings.ignored_pairs ?? []).map(normalizePairKey));
const previousByPair = new Map((previousWarnings.warnings ?? []).map((warning) => [
  normalizePairKey(warning.pair_key ?? pairKey(warning.names ?? [])),
  warning
]));

const files = await listImages(selectedDir);
const names = new Map();

for (const file of files) {
  const parsed = parseStandardFilename(file);
  if (!parsed) continue;
  const name = parsed.japaneseName;
  if (!names.has(name)) {
    names.set(name, {
      count: 0,
      files: []
    });
  }
  const entry = names.get(name);
  entry.count += 1;
  entry.files.push(path.relative(root, file));
}

const warnings = detectWarnings([...names.keys()])
  .filter((warning) => !ignoredPairs.has(warning.pair_key))
  .map((warning) => mergePreviousDecision(warning));

const output = {
  generated_at: new Date().toISOString(),
  instructions: [
    "似た種名の候補です。勝手にリネームはしません。",
    "同じ種なら status: confirmed にして chosen_name に寄せる名前を書きます。",
    "実際に別種なら status: ignored に変更し、pair_key を ignored_pairs に追加してください。",
    "確定後のファイル名変更は次のステップで自動化します。"
  ],
  ignored_pairs: [...ignoredPairs].sort(),
  warnings
};

await fs.writeFile(warningsPath, `${YAML.stringify(output, { lineWidth: 0 })}`);

if (warnings.length === 0) {
  console.log("No possible name variants found.");
} else {
  console.warn(`Found ${warnings.length} possible name variant${warnings.length === 1 ? "" : "s"}. Review data/name-warnings.yml.`);
  for (const warning of warnings) {
    console.warn(`- ${warning.names.join(" / ")} -> suggested: ${warning.suggested_name ?? "未提案"}`);
  }
}

function detectWarnings(nameList) {
  const result = [];
  const sorted = nameList.sort((a, b) => a.localeCompare(b, "ja"));
  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      const a = sorted[i];
      const b = sorted[j];
      const distance = levenshtein(a, b);
      if (!isSuspiciousPair(a, b, distance)) continue;

      const key = pairKey([a, b]);
      const suggestedName = suggestName(a, b);
      result.push({
        pair_key: key,
        status: "pending",
        names: [a, b],
        suggested_name: suggestedName,
        reason: reasonForPair(a, b, distance),
        distance,
        search_queries: searchQueries([a, b, suggestedName].filter(Boolean)),
        candidates: [a, b, suggestedName].filter(Boolean).filter(uniqueValue),
        files: Object.fromEntries([a, b].map((name) => [name, names.get(name).files])),
        counts: Object.fromEntries([a, b].map((name) => [name, names.get(name).count]))
      });
    }
  }
  return result;
}

function mergePreviousDecision(warning) {
  const previous = previousByPair.get(warning.pair_key);
  if (!previous) return warning;
  return {
    ...warning,
    status: previous.status ?? warning.status,
    chosen_name: previous.chosen_name ?? warning.chosen_name,
    note: previous.note ?? warning.note
  };
}

function isSuspiciousPair(a, b, distance) {
  if (a === b) return false;
  if (repeatRemovalVariants(a).includes(b) || repeatRemovalVariants(b).includes(a)) return true;
  if (knownStatus(a) !== knownStatus(b) && distance <= 2) return true;
  if (distance === 1 && hasSuspiciousRepeat(a + b)) return true;
  return false;
}

function reasonForPair(a, b, distance) {
  if (repeatRemovalVariants(a).includes(b) || repeatRemovalVariants(b).includes(a)) {
    return "片方に連続した仮名があり、もう片方とほぼ一致します。";
  }
  if (knownStatus(a) !== knownStatus(b)) {
    return "辞書登録済みの名前と未登録の名前が近いため、表記ゆれの可能性があります。";
  }
  return `名前の編集距離が近い候補です。distance=${distance}`;
}

function suggestName(a, b) {
  if (repeatRemovalVariants(a).includes(b)) return b;
  if (repeatRemovalVariants(b).includes(a)) return a;

  const aKnown = knownStatus(a);
  const bKnown = knownStatus(b);
  if (aKnown && !bKnown) return a;
  if (bKnown && !aKnown) return b;
  return null;
}

function knownStatus(name) {
  return Boolean(mainTaxa[name] || todoTaxa[name]);
}

function searchQueries(values) {
  return [...new Set(values)].map((name) => ({
    name,
    google: `https://www.google.com/search?q=${encodeURIComponent(`${name} 生き物`)}`,
    gbif: `https://www.gbif.org/species/search?q=${encodeURIComponent(name)}`
  }));
}

function repeatRemovalVariants(value) {
  const chars = [...value];
  const variants = [];
  for (let index = 1; index < chars.length; index += 1) {
    if (!isKana(chars[index]) || chars[index] !== chars[index - 1]) continue;
    variants.push(chars.filter((_, charIndex) => charIndex !== index).join(""));
  }
  return variants;
}

function hasSuspiciousRepeat(value) {
  return [...value].some((char, index, chars) => index > 0 && isKana(char) && char === chars[index - 1]);
}

function isKana(char) {
  return /[\p{Script=Hiragana}\p{Script=Katakana}ー]/u.test(char);
}

function levenshtein(a, b) {
  const left = [...a];
  const right = [...b];
  const dp = Array.from({ length: left.length + 1 }, () => Array(right.length + 1).fill(0));
  for (let i = 0; i <= left.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= right.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[left.length][right.length];
}

function pairKey(values) {
  return normalizePairKey(values.join("::"));
}

function normalizePairKey(value) {
  return String(value).split("::").sort((a, b) => a.localeCompare(b, "ja")).join("::");
}

function uniqueValue(value, index, values) {
  return values.indexOf(value) === index;
}
