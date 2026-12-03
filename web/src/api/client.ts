import type { AppEvent, Deal, DealTerms, FeedItem, Investor, Match, Offer, StartupDetail, StartupSummary } from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: init?.body ? { "content-type": "application/json", ...init.headers } : init?.headers,
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error ?? res.statusText;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

const post = <T>(path: string, body: unknown = {}) => request<T>(path, { method: "POST", body: JSON.stringify(body) });

export const api = {
  startups: () => request<StartupSummary[]>("/startups"),
  startup: (id: string) => request<StartupDetail>(`/startups/${id}`),
  investors: () => request<Investor[]>("/investors"),
  feed: (investorId: string) => request<FeedItem[]>(`/investors/${investorId}/feed`),
  events: (after = 0) => request<AppEvent[]>(`/events?after=${after}`),

  requestIntro: (investorId: string, startupId: string) => post<{ match: Match }>(`/investors/${investorId}/intro`, { startupId }),
  respondIntro: (startupId: string, investorId: string, accept: boolean) => post<{ match: Match }>(`/startups/${startupId}/intro/respond`, { investorId, accept }),

  offer: (startupId: string) => post<Offer>(`/startups/${startupId}/offer`),
  openDeal: (startupId: string, terms: DealTerms, participants: { investorId: string; weight: number }[]) =>
    post<Deal>(`/startups/${startupId}/deals`, { terms, participants }),

  checkout: (startupId: string, productId: string) => post<{ checkoutUrl: string }>(`/startups/${startupId}/checkout`, { productId }),
};
