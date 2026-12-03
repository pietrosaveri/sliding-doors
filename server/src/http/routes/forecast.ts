import type { Hono } from "hono";
import type { FavorVerdict, NewFactor } from "../../agents/factors.js";
import { forecast } from "../../agents/forecast.js";
import type { TwinRevenueHistory } from "../../agents/revenue-history.js";
import type { Twin, WhyNowVerdict } from "../../agents/scout.js";
import type { Store } from "../../store.js";
import { actorFor, canSeeStartup } from "../auth.js";
import { HttpError, requireResearch, requireStartup } from "../helpers.js";

/**
 * The revenue forecast by analogy (agents/forecast.ts): computed from stored
 * research and CREEM-verified traction, instant, no API calls. Founder, or a
 * matched investor (it is built from the startup's private research).
 */
export function registerForecastRoutes(app: Hono, deps: { store: Store }): void {
  const { store } = deps;
  app.get("/api/startups/:id/forecast", (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    if (!canSeeStartup(store, actorFor(c), startup.id)) throw new HttpError(403, "This startup's research is private until a match");
    return c.json(
      forecast({
        traction: store.getTraction(startup.id),
        histories: requireResearch<Record<string, TwinRevenueHistory>>(store, startup.id, "revenue_history"),
        twins: requireResearch<Twin[]>(store, startup.id, "twins"),
        whyNow: store.getResearch<WhyNowVerdict[]>(startup.id, "why_now") ?? [],
        favorsNow: store.getResearch<FavorVerdict[]>(startup.id, "favors_now") ?? [],
        newFactors: store.getResearch<NewFactor[]>(startup.id, "new_factors") ?? [],
      }),
    );
  });
}
