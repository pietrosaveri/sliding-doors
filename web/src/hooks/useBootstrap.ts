import { useEffect } from "react";
import { api } from "../api/client";
import type { Research } from "../api/types";
import { useStore } from "../state/store";
import { refreshAll } from "./refresh";

/** Loads startups and investors, picks sensible defaults, and keeps the detail in sync with the selection. */
export function useBootstrap(): void {
  const startupId = useStore((s) => s.startupId);
  const investorCount = useStore((s) => s.investors.length);

  useEffect(() => {
    const { set } = useStore.getState();
    Promise.all([api.startups(), api.investors()])
      .then(([startups, investors]) => {
        const s = useStore.getState();
        const startupId =
          (s.startupId && startups.some((x) => x.id === s.startupId) ? s.startupId : null) ??
          startups.find((x) => /seizury/i.test(x.name))?.id ??
          startups[0]?.id ??
          null;
        const investorId = (s.investorId && investors.some((i) => i.id === s.investorId) ? s.investorId : null) ?? investors[0]?.id ?? null;
        set({ startups, investors, startupId, investorId, error: null });
      })
      .catch((err: Error) => set({ error: `Can't reach the API (${err.message}). Is the server running on :8787?` }));

    if (useStore.getState().fixtureEnabled) {
      import("../dev/sample-research.json").then((m) => set({ fixture: m.default as unknown as Partial<Research> }));
    }
  }, []);

  useEffect(() => {
    if (startupId) void refreshAll();
  }, [startupId, investorCount]);
}
