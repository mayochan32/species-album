import observations from "../data/observations.json";
// @ts-ignore 設定ファイルは .mjs で共有する（Astro 側と scripts 側の双方から参照）
import { categories, otherCategory } from "../config/categories.mjs";

export type Observation = {
  slug: string;
  title: string;
  japaneseName: string;
  scientificName: string | null;
  category: string;
  group: string | null;
  family: string | null;
  identificationStatus: string;
  date: string;
  area: string;
  location: {
    countryCode: string | null;
    country: string | null;
    region: string | null;
    municipality: string | null;
    label: string;
    latitude: number;
    longitude: number;
    zoom: number;
    precision: "municipality";
    source?: "gps" | "default" | "manual";
  } | null;
  sequence: number;
  memo: string | null;
  caption: string;
  featured: boolean;
  archived?: boolean;
  customTags?: string[];
  tags: string[];
  image: {
    large: string;
    thumb: string;
    width: number | null;
    height: number | null;
  };
  camera: {
    make: string | null;
    model: string | null;
    lens: string | null;
    focalLength: string | null;
    aperture: string | null;
    shutterSpeed: string | null;
    iso: number | null;
  };
  source: {
    filename: string;
    exifDateTime: string | null;
  };
};

export const allObservationRecords = observations as Observation[];

export const allObservations = allObservationRecords.filter((item) => item.archived !== true);

export const recentObservations = allObservations.slice(0, 12);

export const allFeaturedObservations = allObservations.filter((item) => item.featured);

export const featuredObservations = allFeaturedObservations.slice(0, recentObservations.length);

export const unidentifiedObservations = allObservations.filter((item) => isUnidentifiedObservation(item));

export const allTags = [...new Set(allObservations.flatMap((item) => item.tags))]
  .sort((a, b) => a.localeCompare(b, "ja"));

export const allGroups = [...new Set(allObservations.map((item) => item.group).filter(Boolean))]
  .sort((a, b) => String(a).localeCompare(String(b), "ja")) as string[];

export type GroupSection = {
  id: string;
  label: string;
  groups: string[];
};

// 大分類のセクションを src/config/categories.mjs の定義から生成する。
// 定義にある分類群は定義順に並べ、定義にない分類群は最後尾の「その他」に落とす。
export const groupSections: GroupSection[] = buildGroupSections();

export const allGroupsSorted: string[] = groupSections.flatMap((section) => section.groups);

// 分類群（group）が属する大分類の表示名を返す。定義にない場合は「その他」。
export function categoryLabelForGroup(group: string): string {
  for (const category of categories) {
    if (category.groups.includes(group)) return category.label;
  }
  return otherCategory.label;
}

// カテゴリ名（category）が属する大分類の表示名を返す。定義にない場合は「その他」。
export function categoryLabelForCategory(category: string): string {
  for (const definition of categories) {
    if (definition.categories.includes(category)) return definition.label;
  }
  return otherCategory.label;
}

function buildGroupSections(): GroupSection[] {
  const assigned = new Set<string>();
  const sections: GroupSection[] = [];

  for (const definition of categories) {
    const groups = definition.groups.filter((group: string) => {
      if (!allGroups.includes(group) || assigned.has(group)) return false;
      assigned.add(group);
      return true;
    });
    if (groups.length > 0) {
      sections.push({ id: definition.id, label: definition.label, groups });
    }
  }

  const rest = allGroups.filter((group) => !assigned.has(group));
  if (rest.length > 0) {
    sections.push({ id: otherCategory.id, label: otherCategory.label, groups: rest });
  }

  return sections;
}

export const seasonOrder = ["春", "夏", "秋", "冬"];

export const allSeasons = seasonOrder.filter((season) =>
  allObservations.some((item) => seasonForDate(item.date) === season)
);

export const allMonths = [...new Set(allObservations.map((item) => monthKeyForDate(item.date)))]
  .sort((a, b) => b.localeCompare(a));

export const allMonthNumbers = [...new Set(allObservations.map((item) => monthNumberForDate(item.date)))]
  .sort((a, b) => a - b);

export function observationsByTag(tag: string) {
  return allObservations.filter((item) => item.tags.includes(tag));
}

export function isUnidentifiedObservation(item: Observation) {
  return item.identificationStatus === "未分類"
    || item.identificationStatus === "未同定"
    || item.tags.includes("未同定")
    || item.tags.includes("未分類");
}

export function observationsByGroup(group: string) {
  return allObservations.filter((item) => item.group === group);
}

export function observationsBySeason(season: string) {
  return allObservations.filter((item) => seasonForDate(item.date) === season);
}

export function observationsByMonth(month: string) {
  return allObservations.filter((item) => monthKeyForDate(item.date) === month);
}

export function observationsByMonthNumber(month: number) {
  return allObservations.filter((item) => monthNumberForDate(item.date) === month);
}

export function formatDate(date: string) {
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric"
  }).format(new Date(`${date}T00:00:00+09:00`));
}

export function seasonForDate(date: string) {
  const month = Number(date.slice(5, 7));
  if (month >= 3 && month <= 5) return "春";
  if (month >= 6 && month <= 8) return "夏";
  if (month >= 9 && month <= 11) return "秋";
  return "冬";
}

export function monthKeyForDate(date: string) {
  return date.slice(0, 7);
}

export function monthNumberForDate(date: string) {
  return Number(date.slice(5, 7));
}

export function formatMonth(month: string) {
  const [year, monthNumber] = month.split("-");
  return `${year}年${Number(monthNumber)}月`;
}

export function formatMonthNumber(month: number | string) {
  return `${Number(month)}月`;
}
