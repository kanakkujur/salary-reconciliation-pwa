import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/salary-reconciliation-pwa/",
  plugins: [react()],
});
