// サイト内 URL を Astro の base 設定（import.meta.env.BASE_URL）に合わせて組み立てる。
// base="/"（ルート配置）では従来どおり "/images/..." を返し、
// base="/species-album"（サブパス配置）では "/species-album/images/..." を返す。
// 引数は先頭スラッシュの有無を問わない（"/images/..." でも "images/..." でもよい）。
export function withBase(path: string): string {
  const base = import.meta.env.BASE_URL || "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  const normalizedPath = String(path).replace(/^\/+/, "");
  return `${normalizedBase}${normalizedPath}`;
}
