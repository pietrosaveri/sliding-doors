import type { MatchStatus } from "../../api/types";
import { STATUS_LABEL, ruleDetail, ruleLabel, thesisLines } from "../../lib/labels";
import { investorColor } from "../../lib/palette";
import { useStore } from "../../state/store";
import { DealBox } from "./DealBox";
import { MatchActions } from "./MatchActions";

export function InvestorPanel({ investorId }: { investorId: string }) {
  const investors = useStore((s) => s.investors);
  const detail = useStore((s) => s.detail);
  const feed = useStore((s) => s.feeds[investorId]);
  const idx = investors.findIndex((i) => i.id === investorId);
  const investor = investors[idx];
  if (!investor || !detail) return null;
  const match = detail.matches.find((m) => m.investorId === investorId);
  const item = feed?.find((f) => f.profile.startupId === detail.id);
  const status: MatchStatus = item?.status ?? match?.status ?? "none";
  const check = item?.check ?? match?.check;

  return (
    <>
      <p className="eyebrow">
        <span className="dot" style={{ background: investorColor(idx) }} /> Investor station
      </p>
      <h2>{investor.name}</h2>
      <div className="chips">
        {thesisLines(investor.thesis).map((l) => (
          <span className="chip" key={l}>
            {l}
          </span>
        ))}
      </div>
      <section className="block">
        <h3>
          Thesis check <span className={`badge badge-${status}`}>{STATUS_LABEL[status]}</span>
        </h3>
        {check ? (
          <ul className="checks">
            {check.reasons.map((r) => (
              <li key={r.rule} className={r.ok ? "ok" : "no"}>
                <span>{r.ok ? "✓" : "✕"}</span> {ruleLabel(r.rule)} <span className="muted">{ruleDetail(r.rule, r.detail)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">No verified traction yet.</p>
        )}
        <p className="muted small">
          {status === "matched"
            ? `${investor.name} now sees ${detail.name} by name.`
            : `${investor.name} sees only "${detail.codename}", the sector, country and verified numbers.`}
        </p>
      </section>
      <section className="block">
        <h3>Matchmaking</h3>
        <MatchActions investorId={investorId} startupId={detail.id} status={status} matches={check?.matches ?? false} />
      </section>
      <DealBox />
    </>
  );
}
