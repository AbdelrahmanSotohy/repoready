import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import globals from "globals";

export default tseslint.config(
  { ignores: ["dist", "dist-demo", "coverage", "test-results", "playwright-report", ".tmp"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      "no-control-regex": "off",
      "no-console": "error",
      eqeqeq: "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    // The core is shared with the browser demo, so it may not import Node modules.
    files: ["src/core/**/*.ts", "src/demo/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: ["node:*", "../node/*", "../server/*", "../cli/*"] }],
      "no-restricted-globals": ["error", "process", "Buffer", "window", "document"],
    },
  },
  {
    // Only the git module and the one that opens the browser may start a process, and only without a shell.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/node/git.ts", "src/server/open-link.ts"],
    rules: { "no-restricted-imports": ["error", { paths: ["node:child_process", "child_process"] }] },
  },
  {
    files: ["src/web/**/*.tsx"],
    ...jsxA11y.flatConfigs.recommended,
    rules: { ...jsxA11y.flatConfigs.recommended.rules, "jsx-a11y/label-has-associated-control": ["error", { depth: 4 }] },
  },
  {
    files: ["src/web/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: globals.node },
    rules: { "no-console": "off" },
  },
);
