import type { AppEvent, Investor, SalePayload, SplitPayoutPayload, StartupSummary } from "../api/types";
import type { Tone } from "../state/store";
import { euros } from "./format";
import { killerLabel } from "./labels";

interface Ctx {
  investors: Investor[];
  startups: StartupSummary[];
}

export interface Described {
  title: string;
  detail?: string;
  tone: Tone;
}

export function describeEvent(e: AppEvent, ctx: Ctx): Described {
  const inv = ctx.investors.find((i) => i.id === e.investorId)?.name ?? "An investor";
  const st = ctx.startups.find((s) => s.id === e.startupId)?.name ?? "A startup";
  const p = (e.payload ?? {}) as Record<string, unknown>;
  switch (e.type) {
    case "sale": {
      const s = p as unknown as SalePayload;
      return { title: `Sale ${euros(s.amount)}`, detail: `${st} · verified by CREEM`, tone: "sale" };
    }
    case "traction_updated":
      return { title: `MRR ${euros(Number(p.mrr ?? 0))}`, detail: `${st} traction refreshed`, tone: "info" };
    case "threshold_crossed":
      return { title: `${inv} alerted`, detail: `${String(p.codename ?? st)} crossed the thesis at ${euros(Number(p.mrr ?? 0))} MRR`, tone: "alert" };
    case "intro_requested":
      return { title: "Intro requested", detail: `${inv} wants to meet ${st}`, tone: "match" };
    case "matched":
      return { title: "Match!", detail: `${inv} and ${String(p.startupName ?? st)} both said yes`, tone: "match" };
    case "intro_declined":
      return { title: "Intro declined", detail: `${st} passed on ${inv}`, tone: "info" };
    case "deal_opened":
      return { title: "Deal opened", detail: `Revenue split live on CREEM for ${st}`, tone: "deal" };
    case "split_payout": {
      const sp = p as unknown as SplitPayoutPayload;
      const total = sp.payouts?.reduce((s, x) => s + x.amount, 0) ?? 0;
      return { title: `Split payout ${euros(total)}`, detail: `${sp.payouts?.length ?? 0} recipients paid from the sale`, tone: "deal" };
    }
    case "deal_repaid":
      return { title: "Cap reached", detail: `Deal repaid (${euros(Number(p.repaid ?? 0))}); split removed`, tone: "deal" };
    case "split_missing":
      return { title: "Split missing", detail: `The CREEM split for ${st} was removed`, tone: "warn" };
    case "churn":
      return { title: "Subscription ended", detail: st, tone: "warn" };
    case "startup_joined":
      return { title: "New train on the network", detail: `${String(p.name ?? st)} · ${String(p.sector ?? "")}`, tone: "info" };
    case "store_launched":
      return { title: "Ticket office open", detail: `${st} launched ${(p.tiers as unknown[] | undefined)?.length ?? 0} tiers on CREEM`, tone: "info" };
    case "twins_found":
      return { title: `${Number(p.count ?? 0)} twins found`, detail: ((p.names as string[] | undefined) ?? []).join(", "), tone: "info" };
    case "killers_found":
      return { title: `${Number(p.count ?? 0)} killers found`, detail: st, tone: "info" };
    case "why_now_ready":
      return { title: "Why-now signals ready", detail: st, tone: "info" };
    case "killer_signal":
      return { title: "Killer signal", detail: `${String(p.twin ?? "")}: ${killerLabel(String(p.category ?? ""))}`, tone: "warn" };
    default:
      return { title: e.type, tone: "info" };
  }
}
