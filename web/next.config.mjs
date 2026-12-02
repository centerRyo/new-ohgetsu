import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';

/** @type {import('next').NextConfig} */
const nextConfig = {};

export default nextConfig;

// `next dev` でも Cloudflare の binding（env など）を使えるようにする
initOpenNextCloudflareForDev();
