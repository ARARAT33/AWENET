import { defineConfig, type Plugin, type ViteDevServer } from "vite";

const catalog = [
  { name: "Figma", category: "Design", url: "https://figma.com", mark: "F" },
  { name: "GitHub", category: "Development", url: "https://github.com", mark: "G" },
  { name: "Excalidraw", category: "Whiteboard", url: "https://excalidraw.com", mark: "E" },
  { name: "Photopea", category: "Design", url: "https://photopea.com", mark: "P" },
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
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    catalogApi,
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["awenet.svg"],
      manifest: {
        name: "AWENET",
        short_name: "AWENET",
        description: "AWENET — միասնական թվային էկոհամակարգ",
        lang: "hy",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#0b1017",
        theme_color: "#101923",
        icons: [
          { src: "/awenet.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }
        ]
      },
      workbox: {
        navigateFallback: "/index.html",
        globPatterns: ["**/*.{js,css,html,svg,ico,png,woff2}"]
      }
    })
  ],
  clearScreen: false,
  server: { host: "0.0.0.0", port: 1420, strictPort: true },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: { target: "chrome105" }
});
