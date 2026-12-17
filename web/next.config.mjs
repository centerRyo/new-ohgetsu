import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Workers 上での画像最適化は Cloudflare Images（有料）が必要になるため使わない。
  // 店の画像は R2 + CDN から、そのままの大きさで配信する。
  images: { unoptimized: true },
};

export default nextConfig;

// `next dev` でも Cloudflare の binding（env など）を使えるようにする
initOpenNextCloudflareForDev();
