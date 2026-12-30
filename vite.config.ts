/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  // Local dev proxy target for the NestJS API (same-origin cookies work through the proxy).
  const env = loadEnv(mode, process.cwd(), "API_");
  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: "0.0.0.0",
      port: 3000,
      strictPort: true,
      // Preview gateway forwards requests with its own fcapp.run hostname;
      // allow it (and any other subdomain on that domain) through Vite's host check.
      allowedHosts: ["ws-fddd-ae-e-af-mcslosajtv.cn-hongkong-vpc.fcapp.run", ".fcapp.run"],
      hmr: {
        port: 3000,
      },
      proxy: {
        "/api": {
          target: env.API_PROXY_TARGET || "http://127.0.0.1:4000",
          changeOrigin: false,
        },
      },
    },
    test: {
      environment: "jsdom",
      setupFiles: ["./tests/setup.ts"],
      include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.ts"],
      restoreMocks: true,
    },
  };
});
