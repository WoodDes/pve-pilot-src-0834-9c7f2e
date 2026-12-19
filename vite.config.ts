import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: { rollupOptions: { input: { main: "index.html", toast: "toast.html", markers: "markers.html" } } },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  // v0.6.3: auto-build Web Worker (src/lib/weaponBuilder.worker.ts) is emitted as an ES module
  // worker (WebView2 / WebKitGTK support module workers; allowed by CSP default-src 'self').
  worker: {
    format: "es",
  },
});
