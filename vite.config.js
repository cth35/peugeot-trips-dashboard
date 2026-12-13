import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Application 100 % statique : pas de proxy vers un backend.
export default defineConfig({
  plugins: [react()],
});
