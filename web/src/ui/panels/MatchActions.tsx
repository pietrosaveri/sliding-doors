import { api } from "../../api/client";
import type { MatchStatus } from "../../api/types";
import { useAction } from "../common";

/** Double consent: the investor asks, the founder accepts. Both buttons live here for the demo. */
export function MatchActions({ investorId, startupId, status, matches }: { investorId: string; startupId: string; status: MatchStatus; matches: boolean }) {
  const { busy, error, run } = useAction();
  return (
    <div className="actions">
      <div className="role">
        <span className="role-tag inv">Investor</span>
        <button className="btn" disabled={busy || !matches || status === "intro_requested" || status === "matched"} onClick={() => run(() => api.requestIntro(investorId, startupId))}>
          {status === "intro_requested" || status === "matched" ? "Intro requested ✓" : "Request intro"}
        </button>
      </div>
      <div className="role">
        <span className="role-tag fou">Founder</span>
        <button className="btn primary" disabled={busy || status !== "intro_requested"} onClick={() => run(() => api.respondIntro(startupId, investorId, true))}>
          {status === "matched" ? "Accepted ✓" : "Accept"}
        </button>
        <button className="btn ghost" disabled={busy || status !== "intro_requested"} onClick={() => run(() => api.respondIntro(startupId, investorId, false))}>
          Decline
        </button>
      </div>
      {!matches && <p className="muted small">The startup doesn't meet this thesis yet, so no intro can be requested.</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
