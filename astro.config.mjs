import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  // 公開先の URL に書き換えてください（サイトマップ生成に使われます）。
  site: "https://example.com",
  // 配置先のパス。既定はルート配置（"/"）。サブパスに置く場合は
  // ビルド時に環境変数 ASTRO_BASE で指定します（例: ASTRO_BASE=/species-album）。
  // コード側のリンクや画像パスは src/lib/paths.ts の withBase() がこの値に追随します。
  base: process.env.ASTRO_BASE ?? "/",
  output: "static",
  integrations: [sitemap()]
});
