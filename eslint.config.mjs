import ts from "typescript-eslint";
export default ts.config(
  {
    ignores: [
      "release/**",
      "**/dist/**",
      "**/.e2e/**",
      "**/test-results/**",
      "**/playwright-report/**",
      "**/node_modules/**",
    ],
  },
  ...ts.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
    },
  },
);
