import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
    },
  },
  {
    // D2: UI chỉ đi qua src/server/queries, src/server/actions và src/contracts.
    files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    ignores: ["src/app/api/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/db", "@/db/*", "@/server/repo", "@/server/repo/*"],
              message: "D2: UI không import db/ hay repo/; dùng src/server/queries|actions.",
            },
          ],
        },
      ],
    },
  },
  {
    // Lớp domain là logic thuần, không IO (D2).
    files: ["src/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/db", "@/db/*", "@/server", "@/server/*", "next", "next/*", "react"],
              message: "src/domain là logic thuần: không import db, server, next, react.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "next-env.d.ts",
    "drizzle/**",
    ".data/**",
    // D38: service worker thuần JS chạy trong ngữ cảnh worker (không qua bundler).
    "public/sw.js",
  ]),
]);
