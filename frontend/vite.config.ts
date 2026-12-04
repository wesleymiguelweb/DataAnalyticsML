import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// VITE_WEB=1 → versão web (Pyodide no navegador, caminhos relativos, saída em dist-web). Sem ela → interface do servidor local.
const web = process.env.VITE_WEB === "1";

export default defineConfig({
  plugins: [react()],
  base: web ? "./" : "/",
  publicDir: web ? "public-web" : "public",
  build: { outDir: web ? "dist-web" : "../backend/static", emptyOutDir: true },
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8000" } },
});
