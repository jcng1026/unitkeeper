import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "docs/**",
      "**/playwright-report/**",
      "**/test-results/**",
      // Copied unchanged from the setup-verification skill; updates are recognised by its hash.
      ".claude/hooks/**",
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["apps/api/**", "apps/worker/**", "packages/**", "*.js", "apps/web/*.ts"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["apps/web/src/**"],
    languageOptions: { globals: globals.browser },
  },
  {
    rules: {
      // Security design §4.4: never render raw HTML from data.
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "dangerouslySetInnerHTML is banned (security design §4.4).",
        },
      ],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
);
