import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  // 公開先の URL に書き換えてください（サイトマップ生成に使われます）。
  site: "https://example.com",
  output: "static",
  integrations: [sitemap()]
});
