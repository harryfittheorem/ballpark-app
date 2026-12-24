import path from "node:path";
import { fileURLToPath } from "node:url";

const replitDevDomain = process.env.REPLIT_DEV_DOMAIN;
const replitExpoDevDomain = process.env.REPLIT_EXPO_DEV_DOMAIN;

const allowedOrigins = [
  "localhost:5000",
  "localhost:3000",
  // Production domains
  "ballpark-app.replit.app",
  "ih.fittcoaching.ai",
  // Dynamic Replit dev domains
  ...(replitDevDomain
    ? [replitDevDomain, `${replitDevDomain}:5000`]
    : []),
  ...(replitExpoDevDomain ? [replitExpoDevDomain] : []),
];

const isDev = process.env.NODE_ENV !== 'production';

// Plain JavaScript on purpose: a next.config.ts makes every production start load
// TypeScript and the native SWC compiler just to read this file.
/** @type {import("next").NextConfig} */
const nextConfig = {
  // OAuth authorization codes/state must never appear in development request logs.
  logging: { incomingRequests: { ignore: [/\/api\/crm\/gmail\/callback(?:\?|$)/] } },
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },
  // Post-merge builds must not replace files used by the running dev server.
  // `next build` and `next start` both use the production directory.
  distDir: isDev ? ".next" : ".next-build",
  // Standalone output bundles everything needed into .next-build/standalone/server.js
  // so the production container can start without a separate build step persisting.
  output: isDev ? undefined : "standalone",
  outputFileTracingRoot: path.dirname(fileURLToPath(import.meta.url)),
  experimental: {
    // Load each route on first use instead of all of them at boot, which delayed
    // startup on new Autoscale instances.
    preloadEntriesOnStart: false,
    serverActions: {
      allowedOrigins,
    },
  },
  async headers() {
    const embedHeaders = [
      {
        source: '/forms/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: 'frame-ancestors *' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        source: '/embed/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Cache-Control', value: 'public, max-age=300' },
        ],
      },
    ];
    if (!isDev) return embedHeaders;
    return [
      ...embedHeaders,
      {
        source: '/(.*)',
        headers: [
          { key: 'Cache-Control', value: 'no-store, must-revalidate' },
          { key: 'Pragma', value: 'no-cache' },
        ],
      },
    ];
  },
  async rewrites() {
    // beforeFiles: run BEFORE Next.js app-router pages so the expo-platform
    // requests are proxied to Metro (port 8080) before the auth layer can
    // redirect unauthenticated requests to /login.
    const expoRewrites = [
      // Expo manifest request (expo-platform header present)
      {
        source: "/",
        has: [{ type: "header", key: "expo-platform" }],
        destination: "http://localhost:8080/",
      },
      {
        source: "/:path+",
        has: [{ type: "header", key: "expo-platform" }],
        destination: "http://localhost:8080/:path+",
      },
      // JS bundle downloads (platform=ios or platform=android query param)
      {
        source: "/:path*",
        has: [{ type: "query", key: "platform", value: "ios" }],
        destination: "http://localhost:8080/:path*",
      },
      {
        source: "/:path*",
        has: [{ type: "query", key: "platform", value: "android" }],
        destination: "http://localhost:8080/:path*",
      },
      // React Native assets (fonts, images) — path-based, no special header needed
      {
        source: "/assets/:path*",
        destination: "http://localhost:8080/assets/:path*",
      },
      // Source maps
      {
        source: "/symbolicate",
        destination: "http://localhost:8080/symbolicate",
      },
    ];
    return {
      beforeFiles: expoRewrites,
    };
  },
};

export default nextConfig;
