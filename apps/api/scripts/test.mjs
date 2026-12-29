// Runs Jest with ESM support (ts-jest emits ESM because the API is an ESM project).
// The non-secret local test environment (.env.test) is loaded here, in the parent process, so that
// ESM test modules (and the Prisma CLI spawned by them) see it — Jest's setupFiles run too late for ESM.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { config as loadDotenv } from "dotenv";

const cwd = fileURLToPath(new URL("..", import.meta.url));
loadDotenv({ path: join(cwd, ".env.test"), quiet: true });

// Workspace hoisting may place jest at the repo root; resolve its package.json from this package.
const require = createRequire(import.meta.url);
const jestBin = join(dirname(require.resolve("jest/package.json")), "bin", "jest.js");
const env = {
  ...process.env,
  NODE_OPTIONS: [process.env.NODE_OPTIONS, "--experimental-vm-modules"].filter(Boolean).join(" "),
};
const code = await new Promise((resolve) => {
  const child = spawn(process.execPath, [jestBin, ...process.argv.slice(2)], { stdio: "inherit", env, cwd });
  child.on("exit", (c) => resolve(c ?? 1));
});
process.exit(code);
