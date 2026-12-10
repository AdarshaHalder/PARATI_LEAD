import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      NODE_ENV: "test",
      // Dummy keys so every provider counts as configured; tests stub global fetch.
      APOLLO_API_KEY: "test-apollo",
      HUNTER_API_KEY: "test-hunter",
      SERPAPI_API_KEY: "test-serp",
      META_ACCESS_TOKEN: "test-meta",
      OPENAI_API_KEY: "",
    },
  },
});
