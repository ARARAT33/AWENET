import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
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