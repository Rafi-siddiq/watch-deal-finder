import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Silences a noisy Next 16 dev-only crash in the static-route indicator's HMR
  // handler (handleStaticIndicator / `isrManifest`). Cosmetic; no production effect.
  devIndicators: false,
  // The sign-in page is gone; old bookmarks still work.
  redirects: async () => [{ source: "/login", destination: "/", permanent: false }],
  headers: async () => [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }],
};

export default nextConfig;
