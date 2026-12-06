import { withBase } from "./paths";

export const OBSERVATION_PAGE_SIZE = 60;
export const PAGE_SIZE_OPTIONS = [12, 60, 120, 240];
export const FEATURED_PAGE_SIZE_OPTIONS = PAGE_SIZE_OPTIONS;
export const OBSERVATION_PAGE_SIZE_OPTIONS = PAGE_SIZE_OPTIONS;
export const TAG_PAGE_SIZE_OPTIONS = PAGE_SIZE_OPTIONS;
export const DEFAULT_PAGE_SIZE = 60;
export const DEFAULT_FEATURED_PAGE_SIZE = DEFAULT_PAGE_SIZE;
export const DEFAULT_OBSERVATION_PAGE_SIZE = DEFAULT_PAGE_SIZE;
export const DEFAULT_TAG_PAGE_SIZE = DEFAULT_PAGE_SIZE;

export function pageCountFor(items, pageSize = OBSERVATION_PAGE_SIZE) {
  return Math.max(1, Math.ceil(items.length / pageSize));
}

export function pageItems(items, page, pageSize = OBSERVATION_PAGE_SIZE) {
  const start = (page - 1) * pageSize;
  return items.slice(start, start + pageSize);
}

export function paginationInfo(items, page, basePath, pageSize = OBSERVATION_PAGE_SIZE) {
  const totalPages = pageCountFor(items, pageSize);
  const normalizedBasePath = basePath.endsWith("/") ? basePath : `${basePath}/`;
  return {
    page,
    totalPages,
    totalItems: items.length,
    firstItem: items.length === 0 ? 0 : (page - 1) * pageSize + 1,
    lastItem: Math.min(page * pageSize, items.length),
    previousUrl: page > 1 ? pageUrl(normalizedBasePath, page - 1) : null,
    nextUrl: page < totalPages ? pageUrl(normalizedBasePath, page + 1) : null
  };
}

// basePath はサイトルート相対（base 未適用）の形で受け取り、
// 返す URL には withBase() で Astro の base を適用する。
export function pageUrl(basePath, page) {
  const normalizedBasePath = basePath.endsWith("/") ? basePath : `${basePath}/`;
  return page === 1 ? withBase(normalizedBasePath) : withBase(`${normalizedBasePath}page/${page}/`);
}

export function featuredBasePathFor(pageSize) {
  return pageSize === DEFAULT_FEATURED_PAGE_SIZE ? "/featured/" : `/featured/${pageSize}/`;
}

export function observationBasePathFor(pageSize) {
  return pageSize === DEFAULT_OBSERVATION_PAGE_SIZE ? "/observations/" : `/observations/${pageSize}/`;
}

export function tagBasePathFor(tag, pageSize) {
  const encodedTag = encodeURIComponent(tag);
  return pageSize === DEFAULT_TAG_PAGE_SIZE ? `/tags/${encodedTag}/` : `/tags/${encodedTag}/${pageSize}/`;
}

export function isFeaturedPageSize(value) {
  return FEATURED_PAGE_SIZE_OPTIONS.includes(Number(value));
}

export function isObservationPageSize(value) {
  return OBSERVATION_PAGE_SIZE_OPTIONS.includes(Number(value));
}

export function isTagPageSize(value) {
  return TAG_PAGE_SIZE_OPTIONS.includes(Number(value));
}
