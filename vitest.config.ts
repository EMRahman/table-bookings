import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      // Rules, settings checks and drawing: plain Node.
      { test: { name: "rules", include: ["test/rules/*.test.ts"] } },
      // The real Worker with a real (local) D1 database.
      {
        plugins: [cloudflareTest({
          wrangler: { configPath: "./wrangler.jsonc" },
          // The per-visitor limit is tested on its own. Here every request shares one address.
          miniflare: { ratelimits: { GUEST_LIMITER: { namespace_id: "1001", simple: { limit: 100_000, period: 60 } } } },
        })],
        test: { name: "worker", include: ["test/worker/*.test.ts"] },
      },
    ],
  },
});
