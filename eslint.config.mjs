// Flat ESLint config for the whole workspace: web (root src), API (apps/api) and shared package.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import prettier from "eslint-config-prettier";
import globals from "globals";

/** Ignored paths that must never be linted (generated, build output, approved static content). */
const ignoreCommon = [
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/coverage/**",
  "**/playwright-report/**",
  "**/test-results/**",
  "apps/api/src/generated/**",
  "public/**",
  "docs/**",
];

export default tseslint.config(
  { ignores: ignoreCommon },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node config/script files (ESLint/Jest/Prisma/Vite configs, helper scripts).
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,cts}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      // TypeScript itself reports undefined identifiers; no-undef cannot see types.
      "no-undef": "off",
      "no-process-env": "off",
    },
  },
  {
    // Approved React design (root src/): the pre-existing unused imports/escapes are warnings (not
    // errors) so the design source is not rewritten just to satisfy lint; tests stay strict.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unused-vars": "warn",
      "no-useless-escape": "warn",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}", "tests/**/*.{ts,tsx}"],
    plugins: { react, "react-hooks": reactHooks, "react-refresh": reactRefresh },
    settings: { react: { formComponents: [] } },
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
      "react/no-unescaped-entities": "off",
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  {
    // Type-aware rules for server/shared TypeScript (uses each package tsconfig via projectService).
    files: ["apps/api/**/*.ts", "packages/shared/**/*.ts"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
    },
  },
  prettier,
);
