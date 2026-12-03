import type { KeenableClient } from "../clients/keenable.js";
import { twinInvestorsQuery, type KeenableSelect } from "../clients/keenable-select.js";
import { sameCompany, slugify, slugsIn, TrustMrrClient, type TrustMrrProfile } from "../clients/trustmrr.js";
import { isMarketCause } from "../domain/deal.js";
import { SkipStep, type StepContext } from "../jobs.js";
import type { Startup, Store } from "../store.js";
import { buildCurves, type TwinCurves } from "./curves.js";
import { addMeasuredVariability, fillFromReferenceClass, measureVariability, RevenueHistorian, type TwinRevenueHistory } from "./revenue-history.js";
import { FactorScout, isMarketFavor, type Favor, type FavorVerdict, type NewFactor } from "./factors.js";
import { fillTwinDates } from "./twin-dates.js";
import type { Llm } from "./llm.js";
import { hasFallen, Scout, type Killer, type StartupBrief, type Twin, type TwinSnapshot, type WhyNowVerdict } from "./scout.js";

/**
 * The research pipeline for one startup: twins → killers → why now → twins'
 * history → twins' verified revenue (TrustMRR) → twins' revenue history → growth curves → twins' investors. Every step saves its result in
 * the `research` table (kind = step name) as soon as it has it, so a run that
 * stops halfway keeps what it paid for.
 */
export const RESEARCH_STEPS = ["twins", "killers", "why_now", "favors", "favors_now", "new_factors", "history", "verified_revenue", "twin_dates", "revenue_history", "revenue_fill", "curves", "twin_investors"] as const;

/** Twin name → its TrustMRR profile, or null when the twin isn't on TrustMRR. */
export type TwinRevenue = Record<string, TrustMrrProfile | null>;
export type ResearchStep = (typeof RESEARCH_STEPS)[number];

export type TwinInvestorRow = Record<string, string> & { twin: string; twinStatus: Twin["status"] };

export interface ResearchDeps {
  store: Store;
  keenable: KeenableClient;
  llm: Llm;
  select?: KeenableSelect | null;
  trustmrr?: TrustMrrClient;
}

export class ResearchPipeline {
  private readonly scout: Scout;
  private readonly factors: FactorScout;

  constructor(private readonly deps: ResearchDeps) {
    this.scout = new Scout(deps.keenable, deps.llm);
    this.factors = new FactorScout(deps.keenable, deps.llm);
  }

  /**
   * Runs the given steps in order inside a job. Steps whose result is already
   * stored are skipped unless `force`; history also skips twins already read.
   */
  async run(startup: Startup, steps: readonly ResearchStep[], ctx: StepContext, opts: { force?: boolean } = {}): Promise<void> {
    const force = opts.force ?? false;
    const cachedUnlessForced = (kind: string) => {
      if (!force && this.deps.store.getResearch(startup.id, kind) !== null) throw new SkipStep("Already done (send force to redo)");
    };
    for (const name of RESEARCH_STEPS.filter((s) => steps.includes(s))) {
      switch (name) {
        case "twins":
          await ctx.step(name, async () => (cachedUnlessForced("twins"), this.twins(startup)), (t) => `${t.length} twins`);
          break;
        case "killers":
          await ctx.step(name, async () => (cachedUnlessForced("killers"), this.killers(startup)), (r) => describeWithFailures(`${r.killers.length} killers`, r.failed));
          break;
        case "why_now":
          await ctx.step(name, async () => (cachedUnlessForced("why_now"), this.whyNow(startup)), (r) => describeWithFailures(`${r.verdicts.length} verdicts`, r.failed));
          break;
        case "favors":
          await ctx.step(name, async () => (cachedUnlessForced("favors"), this.favors(startup)), (r) => describeWithFailures(`${r.favors.length} favors`, r.failed));
          break;
        case "favors_now":
          await ctx.step(name, async () => (cachedUnlessForced("favors_now"), this.favorsNow(startup)), (r) => describeWithFailures(`${r.verdicts.length} verdicts`, r.failed));
          break;
        case "new_factors":
          await ctx.step(
            name,
            async () => (cachedUnlessForced("new_factors"), this.newFactors(startup)),
            (f) => `${f.filter((x) => x.kind === "killer").length} new killers, ${f.filter((x) => x.kind === "favor").length} new favors`,
          );
          break;
        case "history":
          // Stored history is reused as is (no website lookups, no retries); `force` reads it again twin by twin.
          await ctx.step(name, async () => (cachedUnlessForced("history"), this.history(startup, { force })),(r) => describeWithFailures(`${r.read} twins read, ${r.cached} already stored`, r.failed));
          break;
        case "verified_revenue":
          await ctx.step(
            name,
            async () => (cachedUnlessForced("verified_revenue"), this.verifiedRevenue(startup)),
            (r) => `${Object.values(r).filter(Boolean).length} of ${Object.keys(r).length} twins on TrustMRR`,
          );
          break;
        case "revenue_history":
          await ctx.step(
            name,
            async () => (cachedUnlessForced("revenue_history"), this.revenueHistory(startup)),
            (r) => describeWithFailures(`${Object.values(r.histories).filter((h) => h.months.length).length} of ${Object.keys(r.histories).length} twins with a revenue history`, r.failed),
          );
          break;
        case "twin_dates":
          // No API calls: fills empty start/end years and websites from research already stored.
          await ctx.step(name, async () => this.twinDates(startup), (r) => (r.filled.length ? `filled ${r.filled.length}: ${r.filled.join("; ")}` : "nothing to fill"));
          break;
        case "revenue_fill":
          // No API calls: always recomputed from the twins with real figures.
          await ctx.step(name, async () => this.revenueFill(startup), (r) => `${r.filled} twins estimated from the ${r.from} with data; variability ±${Math.round(r.sigma * 100)}% (${r.measured === null ? "default" : `measured ±${Math.round(r.measured * 100)}% on ${r.samples} real months${r.measured > r.sigma ? ", capped" : ""}`})`);
          break;
        case "curves":
          await ctx.step(name, async () => this.curves(startup), (c) => `${c.twins.length} curves`);
          break;
        case "twin_investors":
          await ctx.step(
            name,
            async () => {
              if (!this.deps.select) throw new SkipStep("Needs KEENABLE_API_KEY (SELECT)");
              cachedUnlessForced("twin_investors");
              return this.twinInvestors(startup);
            },
            (rows) => `${rows.length} investor rows`,
          );
          break;
      }
    }
  }

  async twins(startup: Startup): Promise<Twin[]> {
    const twins = await this.scout.findTwins(brief(startup));
    this.save(startup, "twins", twins);
    this.deps.store.emit("twins_found", { count: twins.length, names: twins.map((t) => t.name) }, { startupId: startup.id });
    return twins;
  }

  /** Why the dead and pivoted twins failed. One twin failing doesn't lose the others. */
  async killers(startup: Startup): Promise<{ killers: Killer[]; failed: string[] }> {
    const fallen = this.need<Twin[]>(startup, "twins").filter(hasFallen);
    const { ok, failed } = await settle(fallen, (t) => t.name, (t) => this.scout.findKillers(t, brief(startup)));
    const killers = ok.flat();
    this.save(startup, "killers", killers);
    this.deps.store.emit("killers_found", { count: killers.length }, { startupId: startup.id });
    return { killers, failed };
  }

  async whyNow(startup: Startup): Promise<{ verdicts: WhyNowVerdict[]; failed: string[] }> {
    // A twin's own team or money problems are lessons, not market conditions: only market causes are judged.
    const killers = this.need<Killer[]>(startup, "killers").filter((k) => isMarketCause(k.category));
    const twins = this.deps.store.getResearch<Twin[]>(startup.id, "twins") ?? [];
    const fallbackThen = (k: Killer) => `${twins.find((t) => t.name === k.twin)?.endYear ?? new Date().getFullYear() - 3}-06-01`;
    const { ok: verdicts, failed } = await settle(killers, (k) => `${k.twin} (${k.category})`, (k) => this.scout.whyNow(k, brief(startup), fallbackThen(k)));
    this.save(startup, "why_now", verdicts);
    this.deps.store.emit("why_now_ready", { verdicts: verdicts.map((v) => ({ twin: v.twin, category: v.category, verdict: v.verdict })) }, { startupId: startup.id });
    return { verdicts, failed };
  }

  /** What made each twin grow (dead ones too: they grew before they died). One twin failing doesn't lose the others. */
  async favors(startup: Startup): Promise<{ favors: Favor[]; failed: string[] }> {
    const twins = this.need<Twin[]>(startup, "twins");
    const { ok, failed } = await settle(twins, (t) => t.name, (t) => this.factors.findFavors(t, brief(startup)));
    const favors = ok.flat();
    this.save(startup, "favors", favors);
    this.deps.store.emit("favors_found", { count: favors.length }, { startupId: startup.id });
    return { favors, failed };
  }

  /** Is each favor that was a market condition still available today? (`funding` and `team` were the twin's own.) */
  async favorsNow(startup: Startup): Promise<{ verdicts: FavorVerdict[]; failed: string[] }> {
    const favors = this.need<Favor[]>(startup, "favors").filter((f) => isMarketFavor(f.category));
    const twins = this.deps.store.getResearch<Twin[]>(startup.id, "twins") ?? [];
    // Without a stated date, "then" is the twin's second year.
    const fallbackThen = (f: Favor) => {
      const start = twins.find((t) => t.name === f.twin)?.startYear;
      return start ? `${start + 1}-06-01` : `${new Date().getFullYear() - 3}-06-01`;
    };
    const { ok: verdicts, failed } = await settle(favors, (f) => `${f.twin} (${f.category})`, (f) => this.factors.favorNow(f, brief(startup), fallbackThen(f)));
    this.save(startup, "favors_now", verdicts);
    this.deps.store.emit("favors_now_ready", { verdicts: verdicts.map((v) => ({ twin: v.twin, category: v.category, verdict: v.verdict })) }, { startupId: startup.id });
    return { verdicts, failed };
  }

  /** What today's market has that none of the twins faced: new killers and new favors. */
  async newFactors(startup: Startup): Promise<NewFactor[]> {
    const killers = this.deps.store.getResearch<Killer[]>(startup.id, "killers") ?? [];
    const favors = this.deps.store.getResearch<Favor[]>(startup.id, "favors") ?? [];
    const found = await this.factors.newFactors(brief(startup), { killers, favors });
    this.save(startup, "new_factors", found);
    this.deps.store.emit("new_factors_found", { killers: found.filter((f) => f.kind === "killer").length, favors: found.filter((f) => f.kind === "favor").length }, { startupId: startup.id });
    return found;
  }

  /**
   * Reads each twin's site over time (Time Machine), saving after every twin.
   * Twins already stored are skipped unless `force`; a twin that fails is not
   * stored, so the next run tries it again.
   */
  async history(startup: Startup, opts: { force?: boolean } = {}): Promise<{ history: Record<string, TwinSnapshot[]>; read: number; cached: number; failed: string[] }> {
    const twins = (await this.withSites(startup)).filter((t) => t.url);
    const history = opts.force ? {} : { ...(this.deps.store.getResearch<Record<string, TwinSnapshot[]>>(startup.id, "history") ?? {}) };
    const failed: string[] = [];
    let read = 0;
    let cached = 0;
    for (const [i, twin] of twins.entries()) {
      if (history[twin.name] && !opts.force) {
        cached++;
        continue;
      }
      const progress = (extra: Record<string, unknown>) =>
        this.deps.store.emit("history_progress", { twin: twin.name, done: i + 1, total: twins.length, ...extra }, { startupId: startup.id });
      try {
        const result = await this.scout.twinHistory(twin);
        history[twin.name] = result.snapshots;
        this.save(startup, "history", history);
        read++;
        progress({ snapshots: result.snapshots.length, skipped: result.skipped.length });
      } catch (err) {
        // Time Machine itself unavailable (no key or access): stop, nothing else will work.
        if (isUnavailable(err)) throw err;
        failed.push(`${twin.name}: ${err instanceof Error ? err.message : String(err)}`);
        progress({ error: failed[failed.length - 1] });
      }
    }
    if (twins.length > 0 && read === 0 && cached === 0) throw new Error(`No twin's history could be read. ${failed.join("; ")}`);
    return { history, read, cached, failed };
  }

  /** Looks up the website of twins found without one (one search each) and saves it on the stored twins. */
  private async withSites(startup: Startup): Promise<Twin[]> {
    const twins = this.need<Twin[]>(startup, "twins");
    const missing = twins.filter((t) => !t.url);
    if (missing.length === 0) return twins;
    const sites = await Promise.all(missing.map((t) => this.scout.findSite(t)));
    const found = new Map(missing.map((t, i) => [t.name, sites[i]]));
    const updated = twins.map((t) => (found.get(t.name) ? { ...t, url: found.get(t.name)! } : t));
    if (sites.some(Boolean)) this.save(startup, "twins", updated);
    return updated;
  }

  /**
   * Each twin's revenue as its payment provider reports it, from TrustMRR. A twin
   * counts only when the profile is the same company (same website or name); a
   * twin that isn't listed gets null. One failed lookup doesn't lose the others.
   */
  async verifiedRevenue(startup: Startup): Promise<TwinRevenue> {
    const twins = this.need<Twin[]>(startup, "twins");
    const trustmrr = this.deps.trustmrr ?? new TrustMrrClient();
    const found: TwinRevenue = {};
    await Promise.all(
      twins.map(async (twin) => {
        found[twin.name] = await this.findOnTrustMrr(twin, trustmrr).catch(() => null);
      }),
    );
    this.save(startup, "verified_revenue", found);
    const listed = Object.entries(found).filter(([, p]) => p);
    this.deps.store.emit("verified_revenue_found", { count: listed.length, names: listed.map(([n]) => n) }, { startupId: startup.id });
    return found;
  }

  private async findOnTrustMrr(twin: Twin, trustmrr: TrustMrrClient): Promise<TrustMrrProfile | null> {
    // Slugs from TrustMRR pages that mention the twin, then the slugs its name and domain would have.
    const results = await this.deps.keenable.search({ query: twin.name, site: "trustmrr.com", maxResults: 5 }).catch(() => []);
    const fromDomain = twin.url ? slugify(new URL(twin.url.startsWith("http") ? twin.url : `https://${twin.url}`).hostname.replace(/^www\./, "").split(".")[0]!) : null;
    // A twin found on TrustMRR already points at its page (its url or evidence).
    const known = slugsIn([twin.url ?? "", ...twin.evidence.map((e) => e.url)]);
    const candidates = [...new Set([...known, ...slugsIn(results.map((r) => r.url)), slugify(twin.name), ...(fromDomain && fromDomain !== "trustmrr" ? [fromDomain] : [])])].slice(0, 6);
    for (const slug of candidates) {
      const profile = await trustmrr.profile(slug).catch(() => null);
      if (profile && (known.includes(slug) || sameCompany(profile, twin))) return profile;
    }
    return null;
  }

  /**
   * Each twin's revenue month by month from its start to its end (or today):
   * verified months and totals from TrustMRR (live and archived pages), dated
   * figures reported on the web, and labelled estimates in between (see
   * revenue-history.ts). One twin failing doesn't lose the others.
   */
  async revenueHistory(startup: Startup): Promise<{ histories: Record<string, TwinRevenueHistory>; failed: string[] }> {
    const twins = this.need<Twin[]>(startup, "twins");
    const profiles = this.deps.store.getResearch<TwinRevenue>(startup.id, "verified_revenue") ?? {};
    const killers = this.deps.store.getResearch<Killer[]>(startup.id, "killers") ?? [];
    const historian = new RevenueHistorian(this.deps.keenable, this.deps.llm);
    const { ok, failed } = await settle(twins, (t) => t.name, (t) => historian.forTwin(t, profiles[t.name] ?? null, killers));
    const histories = Object.fromEntries(ok.map((h) => [h.twin, h]));
    this.save(startup, "revenue_history", histories);
    const drawn = ok.filter((h) => h.months.length);
    this.deps.store.emit("revenue_history_ready", { count: drawn.length, names: drawn.map((h) => h.twin) }, { startupId: startup.id });
    return { histories, failed };
  }

  /** Fills twins' empty start years, end years (closed twins) and websites from stored research (no API calls). */
  async twinDates(startup: Startup): Promise<{ filled: string[] }> {
    const { twins, filled } = fillTwinDates(this.need<Twin[]>(startup, "twins"), {
      profiles: this.deps.store.getResearch<TwinRevenue>(startup.id, "verified_revenue") ?? {},
      history: this.deps.store.getResearch<Record<string, TwinSnapshot[]>>(startup.id, "history") ?? {},
      killers: this.deps.store.getResearch<Killer[]>(startup.id, "killers") ?? [],
      revenueHistory: this.deps.store.getResearch<Record<string, TwinRevenueHistory>>(startup.id, "revenue_history") ?? {},
    });
    this.save(startup, "twins", twins);
    return { filled };
  }

  /** Twins with no revenue figure get an estimate from the typical curve of the twins with data (no API calls). */
  async revenueFill(startup: Startup, now = new Date()): Promise<{ filled: number; from: number; sigma: number; measured: number | null; samples: number }> {
    const twins = this.need<Twin[]>(startup, "twins");
    const histories = this.need<Record<string, TwinRevenueHistory>>(startup, "revenue_history");
    const killers = this.deps.store.getResearch<Killer[]>(startup.id, "killers") ?? [];
    // Estimated months get the month-to-month variability measured on this market's real months.
    const filled = fillFromReferenceClass(twins, histories, killers, now);
    const variability = measureVariability(filled, now);
    this.save(startup, "revenue_history", addMeasuredVariability(filled, variability));
    const estimated = Object.values(filled).filter((h) => h.months.some((m) => m.basis === "reference_class")).length;
    return { filled: estimated, from: Object.values(filled).filter((h) => h.months.length > 0).length - estimated, sigma: variability.sigma, measured: variability.measuredSigma, samples: variability.samples };
  }

  /** Growth curves from the stored history and verified revenue (no API calls). */
  curves(startup: Startup): TwinCurves {
    const twins = this.need<Twin[]>(startup, "twins");
    const curves = buildCurves(
      twins,
      this.deps.store.getResearch<Record<string, TwinSnapshot[]>>(startup.id, "history") ?? {},
      this.deps.store.getResearch<TwinRevenue>(startup.id, "verified_revenue") ?? {},
    );
    this.save(startup, "curves", curves);
    return curves;
  }

  /** Who funded the twins (Keenable SELECT): the investors who already know this market. */
  async twinInvestors(startup: Startup): Promise<TwinInvestorRow[]> {
    if (!this.deps.select) throw new Error("Keenable SELECT needs KEENABLE_API_KEY");
    const twins = this.need<Twin[]>(startup, "twins");
    // SELECT reports "0 rows" as an error when the searches find no funding at all: that's an empty answer, not a failure.
    const result = await this.deps.select.query(twinInvestorsQuery(twins.map((t) => ({ name: t.name, about: t.similarity })))).catch((err: unknown) => {
      if (err instanceof Error && /produced 0 rows/i.test(err.message)) return { rows: [] as Record<string, string>[] };
      throw err;
    });
    // SELECT names companies as the press does ("Pear Therapeutics, Inc."): match either way round, and drop rows that belong to no twin.
    const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const twinOf = (company: string) => twins.find((t) => key(company) && (key(company).includes(key(t.name)) || key(t.name).includes(key(company))));
    const rows = result.rows.flatMap((r) => {
      const twin = twinOf(r.company ?? "");
      return twin ? [{ ...r, twin: twin.name, twinStatus: twin.status }] : [];
    });
    this.save(startup, "twin_investors", rows);
    return rows;
  }

  private need<T>(startup: Startup, kind: string): T {
    const data = this.deps.store.getResearch<T>(startup.id, kind);
    if (data === null) throw new MissingResearchError(kind);
    return data;
  }

  private save(startup: Startup, kind: string, data: unknown): void {
    this.deps.store.saveResearch(startup.id, kind, data);
  }
}

/** A step needs the result of an earlier one. */
export class MissingResearchError extends Error {
  constructor(readonly kind: string) {
    super(`Run the ${kind.replace("_", " ")} step first`);
  }
}

export function brief(s: Startup): StartupBrief {
  return { name: s.name, oneLiner: s.oneLiner, sector: s.sector, country: s.country };
}

/** Runs fn on every item; keeps the results that worked, names the ones that failed, and throws only if all failed. */
async function settle<I, R>(items: I[], label: (i: I) => string, fn: (i: I) => Promise<R>): Promise<{ ok: R[]; failed: string[] }> {
  const outcomes = await Promise.allSettled(items.map(fn));
  const ok: R[] = [];
  const failed: string[] = [];
  outcomes.forEach((o, i) => {
    if (o.status === "fulfilled") ok.push(o.value);
    else failed.push(`${label(items[i]!)}: ${o.reason instanceof Error ? o.reason.message : String(o.reason)}`);
  });
  if (items.length > 0 && ok.length === 0) throw new Error(`Every item failed. ${failed.join("; ")}`);
  return { ok, failed };
}

function describeWithFailures(summary: string, failed: string[]): string {
  return failed.length ? `${summary}; failed: ${failed.join("; ")}` : summary;
}

function isUnavailable(err: unknown): boolean {
  return typeof err === "object" && err !== null && "isUnavailable" in err && (err as { isUnavailable: unknown }).isUnavailable === true;
}
