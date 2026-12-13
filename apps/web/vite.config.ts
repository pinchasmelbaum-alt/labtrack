import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", sourcemap: false },
  // `pnpm dev` talks to the local Docker stack (docker compose up) through its gateway.
  server: { proxy: { "/api": "http://localhost:80" } },
});
