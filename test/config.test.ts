import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// The build reads wrangler.toml with the wrangler inside @cloudflare/vite-plugin, not the
// one in package.json. A setting that copy doesn't know is dropped with only a warning,
// so the deploy succeeds and the binding just isn't there.
it("keeps the sign-in rate limit when the build reads the config", () => {
  const plugin = new URL("../node_modules/@cloudflare/vite-plugin/package.json", import.meta.url);
  const { unstable_readConfig } = createRequire(plugin)("wrangler");
  const config = unstable_readConfig({ config: fileURLToPath(new URL("../wrangler.toml", import.meta.url)) });
  const bindings = [...(config.ratelimits ?? []), ...(config.unsafe?.bindings ?? [])];
  expect(bindings.find((b: { name: string }) => b.name === "AUTH_LIMITER")).toMatchObject({ namespace_id: "2001", simple: { limit: 10, period: 60 } });
});
