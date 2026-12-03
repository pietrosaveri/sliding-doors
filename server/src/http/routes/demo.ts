import type { Hono } from "hono";
import * as z from "zod/v4";
import type { Dealmaker } from "../../agents/dealmaker.js";
import type { LaunchedTier } from "../../agents/launcher.js";
import type { CreemGateway } from "../../clients/creem-gateway.js";
import { BrowserMissingError, type TestPurchase } from "../../clients/test-card.js";
import type { Store } from "../../store.js";
import { HttpError, requireStartup } from "../helpers.js";

/**
 * Demo operations: a live test sale from the UI, the investor's portfolio, and a
 * full rehearsal reset. Owner: Sebastiano. Shapes are documented in API_CONTRACT.md.
 */
export interface DemoRouteDeps {
  store: Store;
  creem: CreemGateway;
  dealmaker: Dealmaker;
  /** Pays a checkout with CREEM's test card (a headless browser); faked in unit tests. */
  purchase: TestPurchase;
}

export function registerDemoRoutes(app: Hono, deps: DemoRouteDeps): void {
  const { store, creem, dealmaker } = deps;
  /** Startups with a test-card payment in progress: one at a time each, so a double click doesn't buy twice. */
  const paying = new Set<string>();

  /**
   * Pays one of the startup's launched tiers with the test card, in the background.
   * The sale reaches the UI as a `sale` event once CREEM reports it (a few seconds);
   * if the payment can't be made, a `demo_sale_failed` event says why.
   */
  app.post("/api/startups/:id/demo-sale", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const { productId } = z.object({ productId: z.string().optional() }).parse(await c.req.json().catch(() => ({})));
    const tiers = store.getResearch<LaunchedTier[]>(startup.id, "launched") ?? [];
    if (tiers.length === 0) throw new HttpError(409, "Launch the store first: the startup has no products to sell");
    const tier = productId ? tiers.find((t) => t.productId === productId) : [...tiers].sort((a, b) => a.price - b.price)[0];
    if (!tier) throw new HttpError(404, `Product ${productId} isn't one of this startup's launched tiers`);
    if (paying.has(startup.id)) throw new HttpError(409, "A demo sale is already being paid for this startup");

    const { checkoutUrl } = await creem.createCheckout(startup.creemApiKey, tier.productId);
    paying.add(startup.id);
    const stamp = Date.now();
    void deps
      .purchase(checkoutUrl, { email: `demo-buyer-${stamp}@example.com`, name: `Demo Buyer ${String(stamp).slice(-4)}` })
      .catch((err: unknown) => {
        const error = err instanceof Error ? err.message : String(err);
        console.error(`Demo sale for ${startup.name} failed: ${error}`);
        store.emit("demo_sale_failed", { productId: tier.productId, checkoutUrl, error, browserMissing: err instanceof BrowserMissingError }, { startupId: startup.id });
      })
      .finally(() => paying.delete(startup.id));
    return c.json({ ok: true, productId: tier.productId, tier: tier.name, price: tier.price, checkoutUrl }, 202);
  });

  /** The investor's positions across deals, anonymous until matched. */
  app.get("/api/investors/:id/deals", (c) => {
    const investorId = c.req.param("id");
    if (!store.getInvestor(investorId)) throw new HttpError(404, "Unknown investor");
    return c.json(dealmaker.portfolio(investorId));
  });

  /** Rehearsal reset of every startup: splits removed on CREEM, deals and tickets gone, matches back to "alerted". */
  app.post("/api/demo/reset", async (c) => c.json(await dealmaker.resetAll()));
}
