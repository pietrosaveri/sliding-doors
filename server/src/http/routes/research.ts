import type { Hono } from "hono";
import * as z from "zod/v4";
import { Backtester, BACKTEST_STEPS } from "../../agents/backtest.js";
import type { RiskAssessment } from "../../domain/deal.js";
import { buildCurves, compareWithTwins, type RevenueHistoryLike } from "../../agents/curves.js";
import { Launcher, type LaunchedTier, type LaunchPlan } from "../../agents/launcher.js";
import type { Llm } from "../../agents/llm.js";
import { project } from "../../agents/projection.js";
import { brief, RESEARCH_STEPS, ResearchPipeline, type TwinRevenue } from "../../agents/research.js";
import type { KillerSignal } from "../../agents/monitors.js";
import type { Killer, Twin, TwinSnapshot, WhyNowVerdict } from "../../agents/scout.js";
import { creemClient, type CreemMode } from "../../clients/creem.js";
import type { KeenableClient } from "../../clients/keenable.js";
import type { KeenableSelect } from "../../clients/keenable-select.js";
import type { JobRunner } from "../../jobs.js";
import type { Store } from "../../store.js";
import { HttpError, noLlm, requireLlm, requireResearch, requireSelect, requireStartup } from "../helpers.js";

/**
 * Research (Scout), growth curves, backtests and launch (Launcher).
 * Owner: Pietro. Shapes are documented in API_CONTRACT.md.
 */
export interface ResearchRouteDeps {
  store: Store;
  keenable: KeenableClient;
  llm: Llm | null;
  select?: KeenableSelect | null;
  creemMode: CreemMode;
  jobs: JobRunner;
  riskOf: (verdicts: WhyNowVerdict[], survivors: number) => RiskAssessment;
}

export function registerResearchRoutes(app: Hono, deps: ResearchRouteDeps): void {
  const { store, keenable, llm, jobs } = deps;
  const pipeline = () => new ResearchPipeline({ store, keenable, llm: requireLlm(llm), select: deps.select });

  // ---------- one step at a time (each recomputes; prefer /research/run) ----------

  app.post("/api/startups/:id/research/twins", async (c) => c.json(await pipeline().twins(requireStartup(store, c.req.param("id")))));

  app.post("/api/startups/:id/research/killers", async (c) => c.json((await pipeline().killers(requireStartup(store, c.req.param("id")))).killers));

  app.post("/api/startups/:id/research/why-now", async (c) => c.json((await pipeline().whyNow(requireStartup(store, c.req.param("id")))).verdicts));

  /** Resumes twin by twin; `{ "force": true }` reads every twin again. */
  app.post("/api/startups/:id/research/history", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const { force } = ForceInput.parse(await c.req.json().catch(() => ({})));
    return c.json((await pipeline().history(startup, { force })).history);
  });

  app.post("/api/startups/:id/research/twin-investors", async (c) => {
    requireSelect(deps.select);
    return c.json(await pipeline().twinInvestors(requireStartup(store, c.req.param("id"))));
  });

  // ---------- the whole pipeline, in the background ----------

  app.post("/api/startups/:id/research/run", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const body = RunInput.parse(await c.req.json().catch(() => ({})));
    const p = pipeline();
    const steps = body.steps ?? RESEARCH_STEPS;
    const job = jobs.start("research", startup.id, [...RESEARCH_STEPS.filter((s) => steps.includes(s))], (ctx) => p.run(startup, steps, ctx, { force: body.force }));
    return c.json({ jobId: job.id, job }, 202);
  });

  app.get("/api/jobs/:jobId", (c) => {
    const job = jobs.get(c.req.param("jobId"));
    if (!job) throw new HttpError(404, "Unknown job (jobs are forgotten when the server restarts)");
    return c.json(job);
  });

  // ---------- growth curves (F3) and us vs the twins (F12): computed, no API calls ----------

  app.get("/api/startups/:id/curves", (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    return c.json(buildCurves(
      requireResearch<Twin[]>(store, startup.id, "twins"),
      store.getResearch<Record<string, TwinSnapshot[]>>(startup.id, "history") ?? {},
      store.getResearch<TwinRevenue>(startup.id, "verified_revenue") ?? {},
    ));
  });

  app.get("/api/startups/:id/compare", (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const curves = buildCurves(
      requireResearch<Twin[]>(store, startup.id, "twins"),
      store.getResearch<Record<string, TwinSnapshot[]>>(startup.id, "history") ?? {},
      store.getResearch<TwinRevenue>(startup.id, "verified_revenue") ?? {},
    );
    const prices = (store.getResearch<LaunchedTier[]>(startup.id, "launched") ?? []).map((t) => t.price);
    const comparison = compareWithTwins(store.getTraction(startup.id), curves, prices, new Date(), store.getResearch<Record<string, RevenueHistoryLike>>(startup.id, "revenue_history") ?? {});
    if (!comparison) throw new HttpError(409, "No sales yet: month 0 is the first month with revenue");
    return c.json(comparison);
  });

  // Where the startup could go, against its twins' verified revenue (estimates, no API calls).
  app.get("/api/startups/:id/projection", (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const curves = buildCurves(
      requireResearch<Twin[]>(store, startup.id, "twins"),
      store.getResearch<Record<string, TwinSnapshot[]>>(startup.id, "history") ?? {},
      store.getResearch<TwinRevenue>(startup.id, "verified_revenue") ?? {},
    );
    return c.json(project(store.getTraction(startup.id), curves));
  });

  // ---------- backtests (F6) ----------

  app.get("/api/backtests", (c) => c.json(new Backtester(store, keenable, noLlm, deps.riskOf).list()));

  app.post("/api/backtests", async (c) => {
    const body = BacktestInput.parse(await c.req.json());
    const tester = new Backtester(store, keenable, requireLlm(llm), deps.riskOf);
    const job = jobs.start("backtest", null, [...BACKTEST_STEPS], async (ctx) => void (await tester.run(body, ctx)));
    return c.json({ jobId: job.id, job }, 202);
  });

  // ---------- launch (Launcher) ----------

  /** Proposes tiers with Claude (learning from the twins and their past prices), or saves the founder's own edited plan when one is sent. */
  app.post("/api/startups/:id/launch/plan", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const edited = LaunchPlanInput.optional().parse(await c.req.json().catch(() => undefined));
    const twins = store.getResearch<Twin[]>(startup.id, "twins") ?? [];
    const history = store.getResearch<Record<string, TwinSnapshot[]>>(startup.id, "history") ?? {};
    const context = {
      revenue: store.getResearch<TwinRevenue>(startup.id, "verified_revenue") ?? {},
      killers: store.getResearch<Killer[]>(startup.id, "killers") ?? [],
      whyNow: store.getResearch<WhyNowVerdict[]>(startup.id, "why_now") ?? [],
      signals: store.getResearch<KillerSignal[]>(startup.id, "killer_signals") ?? [],
    };
    const plan: LaunchPlan = edited ?? (await new Launcher(keenable, requireLlm(llm)).plan(brief(startup), twins, history, "EUR", context));
    store.saveResearch(startup.id, "launch_plan", plan);
    return c.json(plan);
  });

  app.post("/api/startups/:id/launch", async (c) => {
    const startup = requireStartup(store, c.req.param("id"));
    const plan = requireResearch<LaunchPlan>(store, startup.id, "launch_plan");
    // Launching only calls CREEM; it needs no model.
    const launched = await new Launcher(keenable, llm ?? noLlm).launch(creemClient(startup.creemApiKey, deps.creemMode), plan);
    store.saveResearch(startup.id, "launched", launched);
    store.emit("store_launched", { tiers: launched.map((t) => ({ name: t.name, price: t.price })) }, { startupId: startup.id });
    return c.json(launched);
  });
}

const ForceInput = z.object({ force: z.boolean().optional() });

const RunInput = z.object({
  steps: z.array(z.enum(RESEARCH_STEPS)).min(1).optional(),
  force: z.boolean().optional(),
});

const BacktestInput = z.object({
  name: z.string().min(1),
  oneLiner: z.string().min(1),
  sector: z.string().min(1),
  country: z.string().optional(),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "asOf must be a date, YYYY-MM-DD"),
});

const LaunchPlanInput = z.object({
  positioning: z.string(),
  goToMarket: z
    .object({
      firstCustomer: z.string(),
      channels: z.array(z.object({ channel: z.string(), why: z.string(), evidence: z.array(z.object({ url: z.string(), quote: z.string() })).default([]) })),
      firstSteps: z.array(z.string()),
      avoid: z.array(z.object({ twin: z.string(), lesson: z.string() })).default([]),
    })
    .optional(),
  tiers: z
    .array(
      z.object({
        name: z.string().min(1),
        price: z.number().int().nonnegative(),
        billing: z.enum(["monthly", "yearly", "one_time"]),
        description: z.string(),
        rationale: z.string().default(""),
        evidence: z.array(z.object({ url: z.string(), quote: z.string() })).default([]),
      }),
    )
    .min(1)
    .max(3),
});
