import { defineConfig, type Plugin, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

const catalog = [
  { name: "Excalidraw", category: "Whiteboard", url: "https://excalidraw.com", mark: "E" },
  { name: "GitHub", category: "Development", url: "https://github.com", mark: "G" },
  { name: "Photopea", category: "Design", url: "https://photopea.com", mark: "P" },
  { name: "Figma", category: "Design", url: "https://figma.com", mark: "F" },
  { name: "Notion", category: "Workspace", url: "https://notion.so", mark: "N" },
  { name: "CodePen", category: "Development", url: "https://codepen.io", mark: "C" }
];

function registerCatalog(server: Pick<ViteDevServer, "middlewares">) {
  server.middlewares.use("/api/catalog", (req, res) => {
    if (req.method !== "GET") {
      res.statusCode = 405;
      res.end();
      return;
    }
    const query = new URL(req.url || "/", "http://localhost").searchParams.get("q")?.toLowerCase() || "";
    const items = catalog.filter(app => (app.name + " " + app.category).toLowerCase().includes(query));
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(items));
  });
}

const catalogApi: Plugin = {
  name: "awenet-catalog-api",
  configureServer: registerCatalog,
  configurePreviewServer: registerCatalog
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    catalogApi,
    VitePWA({
      registerType: "prompt",
      includeAssets: ["awenet.svg", "apple-touch-icon.png", "pwa-192x192.png", "pwa-512x512.png", "pwa-maskable-512x512.png"],
      manifest: {
        id: "/",
        name: "AWENET Versia net",
        short_name: "AWENET",
        description: "AWENET Versia net — Web, Mobile & Desktop platform with encrypted chat, multi-server files, backend hosting, TOTP 2FA, and node sharing.",
        lang: "en",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#FFFBF9",
        theme_color: "#FFFBF9",
        icons: [
          { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/pwa-maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/ws/],
        globPatterns: ["**/*.{js,css,html,svg,ico,png,jpg,woff2}"],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "google-fonts-cache",
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "gstatic-fonts-cache",
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] }
            }
          }
        ]
      },
      devOptions: {
        enabled: true,
        type: "module"
      }
    })
  ],
  clearScreen: false,
  server: { host: "0.0.0.0", port: 3000, allowedHosts: true },
  preview: { host: "0.0.0.0", port: 3000 },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: "chrome105",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/firebase") || id.includes("node_modules/@firebase")) {
            return "firebase";
          }
          return undefined;
        }
      }
    }
  }
});
