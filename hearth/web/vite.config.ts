import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import legacy from "@vitejs/plugin-legacy";

export default defineConfig({
  plugins: [
    react(),
    // Older iPads / Safari: transpile + polyfill so the family board still renders.
    legacy({
      targets: ["defaults", "safari >= 12", "ios >= 12"],
      modernPolyfills: true,
      modernTargets: ["safari >= 12", "ios >= 12", "chrome >= 80", "firefox >= 80", "edge >= 80"],
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8787",
      "/socket.io": { target: "http://localhost:8787", ws: true },
      "/audio": "http://localhost:8787",
      "/webhooks": "http://localhost:8787",
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
