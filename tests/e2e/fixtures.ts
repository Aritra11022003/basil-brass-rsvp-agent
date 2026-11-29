import { test as base, expect } from "@playwright/test";

// Each test gets its own client identity (x-forwarded-for), so the per-client rate limiter, which is deliberately left switched on,
// does not make tests that share one machine interfere with each other. Production behaviour is unchanged.
let counter = 0;
export const test = base.extend({
  page: async ({ page }, provide, info) => {
    counter += 1;
    const ip = `10.${(info.workerIndex % 200) + 1}.${Math.floor(counter / 250) % 250}.${(counter % 250) + 1}`;
    await page.context().setExtraHTTPHeaders({ "x-forwarded-for": ip });
    await provide(page);
  },
});
export { expect };
