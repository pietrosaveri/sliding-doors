import { create } from "zustand";
import type { AppEvent, FeedItem, Investor, Research, StartupDetail, StartupSummary, Traction } from "../api/types";

export type View = "founder" | "investor";

export type Selection =
  | { kind: "train" }
  | { kind: "milestone"; index: number }
  | { kind: "office" }
  | { kind: "investor"; investorId: string }
  | { kind: "signal"; index: number }
  | { kind: "twin"; name: string }
  | { kind: "profile"; startupId: string };

/** Short-lived visual effects triggered by live events. */
export interface Fx {
  sales: { key: number; amount: number; at: number }[];
  bells: Record<string, number>;
  payouts: { key: string; investorId: string; amount: number; at: number }[];
  matchedAt: Record<string, number>;
  toast: { key: number; title: string; detail?: string; tone: Tone } | null;
}

export type Tone = "sale" | "alert" | "match" | "deal" | "info" | "warn";

const params = new URLSearchParams(window.location.search);

interface State {
  view: View;
  startupId: string | null;
  investorId: string | null;
  startups: StartupSummary[];
  investors: Investor[];
  detail: StartupDetail | null;
  feeds: Record<string, FeedItem[]>;
  events: AppEvent[];
  connected: boolean;
  selection: Selection | null;
  year: number;
  fixtureEnabled: boolean;
  fixture: Partial<Research> | null;
  fx: Fx;
  error: string | null;

  set: (patch: Partial<State>) => void;
  select: (s: Selection | null) => void;
  patchTraction: (startupId: string, traction: Traction) => void;
  addEvents: (events: AppEvent[]) => void;
  pushFx: (fn: (fx: Fx) => Partial<Fx>) => void;
}

export const CURRENT_YEAR = new Date().getFullYear();

export const useStore = create<State>((set) => ({
  view: params.get("view") === "investor" ? "investor" : "founder",
  startupId: params.get("startup"),
  investorId: params.get("investor"),
  startups: [],
  investors: [],
  detail: null,
  feeds: {},
  events: [],
  connected: false,
  selection: null,
  year: CURRENT_YEAR,
  fixtureEnabled: params.get("fixture") === "1",
  fixture: null,
  fx: { sales: [], bells: {}, payouts: [], matchedAt: {}, toast: null },
  error: null,

  set: (patch) => set(patch),
  select: (selection) => set({ selection }),
  patchTraction: (startupId, traction) =>
    set((s) => (s.detail && s.detail.id === startupId ? { detail: { ...s.detail, traction } } : {})),
  addEvents: (incoming) =>
    set((s) => {
      const seen = new Set(s.events.map((e) => e.id));
      const fresh = incoming.filter((e) => !seen.has(e.id));
      if (fresh.length === 0) return {};
      return { events: [...s.events, ...fresh].sort((a, b) => a.id - b.id).slice(-80) };
    }),
  pushFx: (fn) => set((s) => ({ fx: { ...s.fx, ...fn(s.fx) } })),
}));

/** Research for the scene: the server's, or the dev fixture when ?fixture=1 (never mixed). */
export function useResearch(): { research: Research | null; sample: boolean } {
  const detail = useStore((s) => s.detail);
  const fixtureEnabled = useStore((s) => s.fixtureEnabled);
  const fixture = useStore((s) => s.fixture);
  if (!detail) return { research: null, sample: false };
  if (fixtureEnabled && fixture) {
    return {
      research: {
        ...detail.research,
        twins: fixture.twins ?? null,
        killers: fixture.killers ?? null,
        whyNow: fixture.whyNow ?? null,
        history: fixture.history ?? null,
      },
      sample: true,
    };
  }
  return { research: detail.research, sample: false };
}

/** Match status between the current startup and an investor. */
export function useMatch(investorId: string | null) {
  return useStore((s) => (investorId ? s.detail?.matches.find((m) => m.investorId === investorId) ?? null : null));
}
