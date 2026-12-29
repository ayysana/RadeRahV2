import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
    // Preview gateway forwards requests with its own fcapp.run hostname;
    // allow it (and any other subdomain on that domain) through Vite's host check.
    allowedHosts: [
      "ws-fddd-ae-e-af-mcslosajtv.cn-hongkong-vpc.fcapp.run",
      ".fcapp.run",
    ],
    hmr: {
      port: 3000,
    },
  },
});
