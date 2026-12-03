import { api } from "../api/client";
import { useStore } from "../state/store";

/** Reloads the current startup and every investor feed. */
export async function refreshAll(): Promise<void> {
  const { startupId, investors, set } = useStore.getState();
  try {
    const [detail, feeds] = await Promise.all([
      startupId ? api.startup(startupId) : Promise.resolve(null),
      Promise.all(investors.map(async (i) => [i.id, await api.feed(i.id)] as const)),
    ]);
    set({ ...(detail ? { detail } : {}), feeds: Object.fromEntries(feeds), error: null });
  } catch (err) {
    set({ error: (err as Error).message });
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** Coalesces bursts of events (sale → traction → threshold) into one reload. */
export function scheduleRefresh(delay = 250): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void refreshAll();
  }, delay);
}
