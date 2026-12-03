import type { Evidence, Twin } from "../api/types";
import { Action, category, eur, fmtDate, More, Pill, Quote, STATUS, VERDICT } from "../app/kit";
import { call, useSession } from "../app/session";
import type { Lane } from "./layout";
import type { StoryData } from "./data";
import { useBubbles } from "./scene/Bubble";

type Dossier = NonNullable<StoryData["dossier"]>;

export function CompanyList({ companies, startupId, sample }: { companies: Twin[]; startupId: string | null; sample: boolean }) {
  const founder = useSession((s) => s.session?.role === "startup" && s.session.id === startupId);
  const toggle = useBubbles((s) => s.toggle);
  return <More label={companies.length ? `Explore all ${companies.length} startups` : "Startup research"}>
    <div className="company-pills">
      {companies.map((t) => <button className="chip" key={t.name} onClick={() => toggle(`${sample ? "company" : "twin"}:${t.name}`)}>{t.name}</button>)}
    </div>
    {!companies.length && <p>No startups found yet.</p>}
    {founder && <Action small kind="outline"
      confirm="Fill missing research steps? This uses paid services and can take a few minutes."
      run={() => call(`/startups/${startupId}/research/run`, { body: {} })}>Fill missing steps</Action>}
  </More>;
}

function Quotes({ evidence }: { evidence?: Evidence[] }) {
  return evidence?.map((e, i) => <Quote key={i} e={e} />);
}

function Source({ url, label = "Source" }: { url: string; label?: string }) {
  return <a href={url} target="_blank" rel="noreferrer">{label}</a>;
}

export function CompanyDetails({ twin, dossier, startupId, proximityBasis }: { twin: Twin; dossier: Dossier; startupId: string | null; proximityBasis?: Lane["proximityBasis"] }) {
  const close = useBubbles((s) => s.close);
  const founder = useSession((s) => s.session?.role === "startup" && s.session.id === startupId);
  const { research, compare, investors } = dossier;
  const causes = research.killers?.filter((k) => k.twin === twin.name) ?? [];
  const verdicts = research.whyNow?.filter((v) => v.twin === twin.name) ?? [];
  const history = [...(research.history?.[twin.name] ?? [])].sort((a, b) => a.asOf.localeCompare(b.asOf));
  const revenue = research.verifiedRevenue?.[twin.name];
  const row = compare?.rows.find((r) => r.twin === twin.name);
  const point = row?.theirsAtSameMonth;
  const receipt = row?.theirRevenueAtSameMonth;
  const funding = investors.filter((i) => i.twins.some((t) => t.twin === twin.name));
  const status = STATUS[twin.status]!;
  const currency = point?.currency && ({ "$": "USD", "€": "EUR", "£": "GBP" }[point.currency] ?? point.currency);
  return <article id="story-selected-detail" className="bubble-card company-details">
    <div className="story-detail-head">
      <h2>{twin.name}</h2>
      <button className="bubble-close" aria-label="Close details" onClick={close}>×</button>
    </div>
    <div className="company-meta"><Pill tone={status.tone}>{status.label}</Pill>
      {twin.startYear && <span>Started {twin.startYear}</span>}
      {twin.endYear && <span>{status.label} in {twin.endYear}</span>}
      {twin.url && <Source url={twin.url} label="Website" />}
    </div>
    <p>{twin.similarity}</p>
    {causes.map((k, i) => <section key={i}>
      <h3>{category(k.category)}</h3>
      <p>{k.explanation}</p>
      {k.diedAround && <small>Around {fmtDate(k.diedAround)}</small>}
      {!!k.evidence.length && <More label="Evidence for this finding"><Quotes evidence={k.evidence} /></More>}
    </section>)}
    {!!twin.evidence.length && <More label="Company sources"><Quotes evidence={twin.evidence} /></More>}
    {revenue && <section><h3>Verified revenue</h3>
      <p>{eur(revenue.last30Days, "USD")} over 30 days and {eur(revenue.allTime, "USD")} in total, as of {fmtDate(revenue.syncedAt)}.</p>
      <Source url={revenue.url} label={`${revenue.provider} via TrustMRR`} />
    </section>}
    {!!history.length && <More label={`Website history (${history.length})`}>
      {history.map((s, i) => <section key={i}><h3>{fmtDate(s.asOf)}</h3>
        {s.tagline && <p>“{s.tagline}”</p>}
        {s.priceTiers.map((t, j) => <p key={j}>{t.name} {t.price}</p>)}
        {s.teamSize != null && <p>Team size: {s.teamSize}</p>}
        {s.openJobs != null && <p>Open jobs: {s.openJobs}</p>}
        {s.url && <Source url={s.url} label="Website" />}
        {s.sources?.filter((src) => src.url !== s.url).map((src, j) => <Quote key={j} e={{ url: src.url, capturedAt: src.acquiredAt }} />)}
        <Quotes evidence={s.evidence} />
      </section>)}
    </More>}
    {compare && row && (point || receipt || row.monthsLeftAtOurAge != null) && <More label={`Compared at your age (month ${compare.ourMonth})`}>
      {proximityBasis === "revenue" && <p>Track distance reflects how closely revenue followed yours at comparable ages.</p>}
      {proximityBasis === "price" && <p>Track distance reflects the difference in listed prices at your age.</p>}
      {point && <p>Nearest snapshot: month {point.month}, {fmtDate(point.asOf)}. {point.tagline} {point.source && <Source url={point.source} />}</p>}
      {point?.minPrice != null && <p>Lowest listed price: {currency ? eur(point.minPrice, currency) : (point.minPrice / 100).toLocaleString("en")}.</p>}
      {row.priceGapPct != null && currency === "EUR" && <p>{row.priceGapPct === 0 ? "Your lowest prices matched." : `Your lowest price was ${Math.abs(row.priceGapPct)}% ${row.priceGapPct < 0 ? "lower" : "higher"}.`}</p>}
      {receipt && <p>Month {receipt.month} revenue: {eur(receipt.revenue, receipt.currency)} ({receipt.trust}). {receipt.source && <Source url={receipt.source} />}</p>}
      {row.monthsLeftAtOurAge != null && <p>{row.stillAliveAtOurAge ? `Continued for another ${row.monthsLeftAtOurAge} months.` : "Its track had already ended at this age."}</p>}
    </More>}
    {!!verdicts.length && <More label="What has changed since then">
      {verdicts.map((v, i) => <section key={i}><h3>{category(v.category)}</h3>
        <small>{("insufficientEvidence" in v && v.insufficientEvidence) ? "Insufficient evidence" : VERDICT[v.verdict]?.label}</small>
        <p>{v.explanation}</p>
        {!!v.then.evidence.length && <><h4>Then · {fmtDate(v.then.asOf)}</h4><Quotes evidence={v.then.evidence} /></>}
        {!!v.now.evidence.length && <><h4>Latest evidence</h4><Quotes evidence={v.now.evidence} /></>}
      </section>)}
    </More>}
    {!!funding.length && <More label="Who invested">
      {funding.map((inv) => <section key={inv.investor}><h3>{inv.investor}</h3>
        {inv.twins.filter((t) => t.twin === twin.name).map((t, i) => <p key={i}>{[t.rounds, t.firstSeen].filter(Boolean).join(", ")} {t.source && <Source url={t.source} />}</p>)}
        {founder && inv.platformInvestorId && <Action small run={() => call(`/startups/${startupId}/invite`, { body: { investorId: inv.platformInvestorId } })}>Invite</Action>}
      </section>)}
    </More>}
  </article>;
}
