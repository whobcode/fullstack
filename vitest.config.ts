import { defineConfig } from "vitest/config";

// Kept apart from vite.config.ts on purpose: that one boots the Cloudflare and
// React Router plugins, and these tests only need the game rules and SQLite.
export default defineConfig({
  test: { environment: "node", include: ["test/**/*.test.ts"] },
});
