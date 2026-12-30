/** @type {import('jest').Config} */
export default {
  testEnvironment: "node",
  extensionsToTreatAsEsm: [".ts"],
  roots: ["<rootDir>/src", "<rootDir>/test"],
  testRegex: ["\\.test\\.ts$", "\\.spec\\.ts$"],
  // every worker gets its own PostgreSQL database and Redis logical database before its first
  // test file — the suites truncate all tables, which is safe per worker and destructive across
  // parallel workers sharing one database (see test/worker-isolation.ts)
  setupFiles: ["<rootDir>/test/worker-isolation.ts"],
  transform: {
    "^.+\\.ts$": ["ts-jest", { useESM: true, tsconfig: "<rootDir>/tsconfig.json" }],
  },
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  clearMocks: true,
  restoreMocks: true,
  testTimeout: 30000,
  maxWorkers: process.env.CI ? 2 : "50%",
};
