import { useEffect, useState } from "react";
import { create } from "zustand";

/**
 * Who is using the app. Demo-grade identity, as agreed in API_CONTRACT.md
 * (B02): every request says who is calling with `X-Actor`; no passwords.
 */
export type Role = "startup" | "investor";

export interface Session {
  role: Role;
  id: string;
  name: string;
}

const KEY = "sd.session";

function read(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export const useSession = create<{ session: Session | null; signIn: (s: Session) => void; signOut: () => void }>((set) => ({
  session: read(),
  signIn: (session) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(session));
    } catch {
      // Private mode: the session lives in memory only.
    }
    set({ session });
  },
  signOut: () => {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // nothing stored
    }
    set({ session: null });
  },
}));

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Fetch against our API, as the current user. */
export async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const s = useSession.getState().session;
  const headers: Record<string, string> = {};
  if (s) headers["X-Actor"] = `${s.role === "startup" ? "founder" : "investor"}:${s.id}`;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`/api${path}`, { method: init.method ?? (init.body !== undefined ? "POST" : "GET"), headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    const message = (data as { error?: string } | null)?.error ?? res.statusText;
    // The saved login points at an account this server doesn't have (e.g. after a database reset): log in again.
    if (res.status === 401 && message === "Unknown actor" && s) {
      useSession.getState().signOut();
      go(`#/login?role=${s.role}&mode=login`);
    }
    throw new ApiError(res.status, message);
  }
  return data as T;
}

/** Tiny hash router: "#/", "#/login?role=startup&mode=signup", "#/app". */
export function useRoute(): { path: string; params: URLSearchParams } {
  const parse = () => {
    const [path, query] = (location.hash.slice(1) || "/").split("?");
    return { path: path || "/", params: new URLSearchParams(query ?? "") };
  };
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export function go(hash: string) {
  location.hash = hash;
  window.scrollTo(0, 0);
}
