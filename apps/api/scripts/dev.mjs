// Development loop: incremental tsc watch + Node --watch restart on emitted files.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const tsc = spawn(
  process.execPath,
  [require.resolve("typescript/bin/tsc"), "-w", "-p", "tsconfig.build.json", "--preserveWatchOutput"],
  { stdio: "inherit" },
);
const run = spawn(
  process.execPath,
  ["--watch", "--watch-path=dist/src", "--watch-preserve-output", "dist/src/main.js"],
  { stdio: "inherit", env: { ...process.env, NODE_ENV: process.env.NODE_ENV ?? "development" } },
);
const stop = (sig) => {
  tsc.kill(sig);
  run.kill(sig);
  process.exit(0);
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
tsc.on("exit", (c) => {
  run.kill();
  process.exit(c ?? 1);
});
run.on("exit", (c) => {
  tsc.kill();
  process.exit(c ?? 1);
});
