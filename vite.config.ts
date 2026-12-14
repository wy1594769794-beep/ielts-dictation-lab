import {buildBank} from "./scripts/build-bank.mjs";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    {
      name:"offline-voice-bank",
      apply:"build",
      buildStart(){
        this.emitFile({type:"asset",fileName:"audio/voices-11.bin",source:buildBank()});
      }
    },
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["app-icon.svg", "maskable-icon.svg"],
      manifest: {
        name: "IELTS Dictation Lab",
        short_name: "Dictation Lab",
        description: "Offline-first daily IELTS listening dictation.",
        theme_color: "#173f35",
        background_color: "#f4f6f1",
        display: "standalone",
        start_url: "./",
        icons: [
          { src: "app-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "maskable-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "maskable" }
        ]
      },
      workbox: {
        navigateFallback: "index.html",
        importScripts: ["./audio-range.js?v=13"],
        globIgnores: ["**/engine/ort*", "**/audio/v11/*.mp3", "**/audio/us/**", "**/audio/uk/**"],
        globPatterns: ["**/*.{js,mjs,css,html,svg,json,mp3,ogg,wav,bin,gz,wasm}"],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        runtimeCaching: [
          {urlPattern:({url})=>url.pathname.includes("/engine/ort"),handler:"CacheFirst",options:{cacheName:"ort-v121"}},
          {
            urlPattern: ({ url }) => url.pathname.includes("/audio/"),
            handler: "CacheFirst",
            options: {
              cacheName: "dictation-audio-v11",
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          },
          {
            urlPattern: ({ url }) => url.hostname === "upload.wikimedia.org",
            handler: "CacheFirst",
            options: {
              cacheName: "dictionary-human-audio-v1",
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          }
        ]
      }
    })
  ],
  test: {
    environment: "jsdom",
    exclude:["**/node_modules/**","tmp/qa/**","dist/**","sites/**"],
    setupFiles: ["./src/test/setup.ts"],
    coverage: { reporter: ["text", "json", "html"] }
  }
});
