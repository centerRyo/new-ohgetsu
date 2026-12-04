import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import staticAssetsIncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache';

// ビルド時に生成したページ（ブログなど）を静的アセットから返す。
// ブログは実行時に fs を読めない（Workers のため）ので、ビルド時生成だけで完結させる。
// ISR（revalidate）は使っていないので、読み取り専用のこのキャッシュで足りる。
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
