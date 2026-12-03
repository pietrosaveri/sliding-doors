import { checkThesis, crossedThreshold } from "../domain/thesis.js";
import type { Traction } from "../domain/traction.js";
import type { InvestorRecord, MatchRecord, Startup, Store } from "../store.js";

/** Matchmaker checks investor theses against verified traction and publishes crossing alerts. */
export interface AnonymousProfile {
  startupId: string;
  /** Shown for an anonymous investor intro until the startup accepts. */
  codename: string;
  sector: string;
  country: string;
  traction: Traction | null;
  verified: true;
}

export class Matchmaker {
  constructor(private readonly store: Store) {}

  evaluate(startup: Startup, traction: Traction): MatchRecord[] {
    return this.store.listInvestors().map((investor) => this.evaluateOne(investor, startup, traction));
  }

  /** A match or a founder invitation reveals the startup name to this investor. */
  profileFor(investorId: string, startupId: string): AnonymousProfile & { name?: string } {
    const startup = this.store.getStartup(startupId);
    if (!startup) throw new Error("Unknown startup");
    const profile: AnonymousProfile = {
      startupId,
      codename: codename(startup.id),
      sector: startup.sector,
      country: startup.country,
      traction: this.store.getTraction(startupId),
      verified: true,
    };
    const match = this.store.getMatch(investorId, startupId);
    return match?.status === "matched" || this.store.hasInvited(investorId, startupId)
      ? { ...profile, name: startup.name } : profile;
  }

  private evaluateOne(investor: InvestorRecord, startup: Startup, traction: Traction): MatchRecord {
    const before = this.store.getMatch(investor.id, startup.id);
    const check = checkThesis(investor.thesis, { sector: startup.sector, country: startup.country, traction });
    const crossed = crossedThreshold(before?.check ?? null, check);
    const status = before?.status && before.status !== "none" ? before.status : crossed ? "alerted" : "none";
    const record: MatchRecord = { investorId: investor.id, startupId: startup.id, matches: check.matches, check, status };
    this.store.saveMatch(record);
    if (crossed) {
      this.store.emit("threshold_crossed", { codename: codename(startup.id), sector: startup.sector, mrr: traction.mrr, reasons: check.reasons }, { startupId: startup.id, investorId: investor.id });
    }
    return record;
  }
}

/** A stable, friendly codename for anonymous profiles, e.g. "Northern Line 4F2A". */
export function codename(id: string): string {
  const lines = ["Northern", "Aurora", "Polar", "Lapland", "Midnight Sun", "Boreal", "Glacier", "Fjord"];
  const hash = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return `${lines[hash % lines.length]} Line ${id.replace(/-/g, "").slice(0, 4).toUpperCase()}`;
}
