import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

export type CustomTagGroup = {
  id: string;
  label: string;
  tags: string[];
};

const customTagsPath = path.join(process.cwd(), "data", "custom-tags.yml");

export const customTagGroups = loadCustomTagGroups();

export const customTagNames = customTagGroups.flatMap((group) => group.tags);

export function isCustomTag(tag: string) {
  return customTagNames.includes(tag);
}

function loadCustomTagGroups(): CustomTagGroup[] {
  if (!fs.existsSync(customTagsPath)) return [];
  const source = fs.readFileSync(customTagsPath, "utf8");
  const parsed = YAML.parse(source) ?? {};
  if (!Array.isArray(parsed.groups)) return [];

  return parsed.groups.map((group) => ({
    id: String(group.id ?? "").trim(),
    label: String(group.label ?? group.id ?? "").trim(),
    tags: Array.isArray(group.tags)
      ? [...new Set(group.tags.map((tag) => String(tag ?? "").trim()).filter(Boolean))]
      : []
  })).filter((group) => group.id && group.label && group.tags.length > 0);
}
