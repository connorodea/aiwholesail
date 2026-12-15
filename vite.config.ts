import { defineConfig, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

const DEV_API_TARGET = "http://127.0.0.1:3203";
const LOCAL_DEV_ORIGIN_RE =
  /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;

const devApiProxy: ProxyOptions = {
  target: DEV_API_TARGET,
  changeOrigin: true,
  configure: (proxy) => {
    proxy.on("proxyReq", (proxyReq, req) => {
      const origin = req.headers.origin;
      if (typeof origin === "string" && LOCAL_DEV_ORIGIN_RE.test(origin)) {
        proxyReq.setHeader("Origin", "http://localhost:8080");
      }
    });
  },
};

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    proxy: {
      "/api": devApiProxy,
      "/mcp": devApiProxy,
      "/health": devApiProxy,
    },
  },
  plugins: [
    react(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  // Strip console.log / .debug / .info / .trace from production bundles.
  // `pure` tells esbuild these calls have no side effects, so the
  // minifier dead-code-eliminates them. console.warn / .error are
  // intentionally NOT marked pure — those are real prod-debug signals
  // that get hooked by error trackers (Sentry-style) and shouldn't be
  // stripped. From D6 tech debt: '[AIWholesaleAnalyzer] Enriched X/Y'
  // and friends were shipping to user browsers. Dev keeps everything.
  esbuild: {
    pure: mode === 'production' ? ['console.log', 'console.debug', 'console.info', 'console.trace'] : [],
  },
  build: {
    // Enable CSS code splitting so each route only loads its own CSS
    cssCodeSplit: true,
    // Target modern browsers for smaller bundles
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks: {
          // Core React runtime — cached long-term
          'vendor-react': ['react', 'react-dom'],
          // Router separate so it can be cached independently
          'vendor-router': ['react-router-dom'],
          // Animation library — only loaded when needed
          'vendor-motion': ['framer-motion'],
          // Icons — large library, separate chunk
          'vendor-icons': ['lucide-react'],
          // Radix UI primitives
          'vendor-radix': [
            '@radix-ui/react-dialog',
            '@radix-ui/react-dropdown-menu',
            '@radix-ui/react-toast',
            '@radix-ui/react-tooltip',
            '@radix-ui/react-tabs',
            '@radix-ui/react-accordion',
            '@radix-ui/react-select',
          ],
          // Data fetching
          'vendor-query': ['@tanstack/react-query'],
        },
      },
    },
  },
}));
