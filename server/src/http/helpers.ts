import type { Llm } from "../agents/llm.js";
import type { KeenableSelect } from "../clients/keenable-select.js";
import type { Startup, Store } from "../store.js";

/** Helpers shared by the route files. */

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 503,
    message: string,
  ) {
    super(message);
  }
}

export function requireStartup(store: Store, id: string): Startup {
  const startup = store.getStartup(id);
  if (!startup) throw new HttpError(404, "Unknown startup");
  return startup;
}

export function requireResearch<T>(store: Store, startupId: string, kind: string): T {
  const data = store.getResearch<T>(startupId, kind);
  if (data === null) throw new HttpError(409, `Run the ${kind.replace("_", " ")} step first`);
  return data;
}

export function requireLlm(llm: Llm | null): Llm {
  if (!llm) throw new HttpError(503, "Claude is not configured (set ANTHROPIC_API_KEY)");
  return llm;
}

export function requireSelect(select: KeenableSelect | null | undefined): KeenableSelect {
  if (!select) throw new HttpError(503, "Keenable SELECT needs KEENABLE_API_KEY");
  return select;
}

/** For routes that only touch CREEM but share code with model-backed agents. */
export const noLlm: Llm = {
  json: () => Promise.reject(new HttpError(503, "Claude is not configured")),
};
