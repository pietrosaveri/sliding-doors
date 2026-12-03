import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import * as z from "zod/v4";
import { ClaudeConductorModel, Conductor, type ConductorModel } from "../../agents/conductor.js";
import { narrate } from "../../agents/narration.js";
import type { KeenableClient } from "../../clients/keenable.js";
import type { Store } from "../../store.js";
import { HttpError, requireStartup } from "../helpers.js";

/**
 * The Conductor, the voice narrator (see _docs/voice-conductor.md).
 * Owner: Pietro. Shapes are documented in API_CONTRACT.md.
 *
 * v1 answers founders only: an investor's questions would need the anonymity
 * rules of B02 in every tool, so `X-Actor: investor:…` gets 403 until then.
 */
export interface VoiceRouteDeps {
  store: Store;
  keenable: KeenableClient;
  /** Built on first use; null when Claude isn't configured (the routes then answer 503). */
  model: () => ConductorModel | null;
}

const TurnInput = z.object({
  startupId: z.string(),
  text: z.string().trim().min(1).max(500),
  conversationId: z.string().optional(),
  screen: z.object({ year: z.number().optional(), selection: z.unknown().optional() }).optional(),
});

export function registerVoiceRoutes(app: Hono, deps: VoiceRouteDeps): void {
  const { store } = deps;
  let conductor: Conductor | null = null;
  const requireConductor = () => {
    if (conductor) return conductor;
    const model = deps.model();
    if (!model) throw new HttpError(503, "Claude is not configured (set ANTHROPIC_API_KEY)");
    return (conductor = new Conductor(store, deps.keenable, model));
  };

  /** One spoken question. Answers as Server-Sent Events: status*, segment+, source*, then done (or error). */
  app.post("/api/voice/turn", async (c) => {
    const body = TurnInput.parse(await c.req.json());
    founderOnly(c.req.header("x-actor"), body.startupId);
    const startup = requireStartup(store, body.startupId);
    const conductor = requireConductor();
    return streamSSE(c, async (stream) => {
      try {
        await conductor.turn(startup, body, (e) => stream.writeSSE({ event: e.type, data: JSON.stringify(e) }));
      } catch (err) {
        console.error("Conductor turn failed:", err);
        await stream.writeSSE({ event: "error", data: JSON.stringify({ type: "error", error: "The Conductor couldn't answer that. Try again." }) });
      }
    });
  });

  /** The line to say for a live event, or 204 when it doesn't deserve one. Instant: no Claude call. */
  app.post("/api/voice/narrate", async (c) => {
    const { eventId } = z.object({ eventId: z.number().int().positive() }).parse(await c.req.json());
    const event = store.listEvents(eventId - 1, 1)[0];
    if (!event || event.id !== eventId) throw new HttpError(404, "Unknown event");
    if (event.startupId) founderOnly(c.req.header("x-actor"), event.startupId);
    const line = narrate(event, store);
    return line ? c.json(line) : c.body(null, 204);
  });
}

/** Claude for the Conductor: CONDUCTOR_MODEL (default claude-opus-5-5) at CONDUCTOR_EFFORT (default low, for a fast first word). */
export function claudeConductorFromEnv(env: NodeJS.ProcessEnv = process.env): ConductorModel {
  const effort = z.enum(["low", "medium", "high"]).catch("low").parse(env.CONDUCTOR_EFFORT);
  return new ClaudeConductorModel(env.CONDUCTOR_MODEL || "claude-opus-5-5", effort);
}

/** Until B02: no header = allowed (today's behaviour); investors and other founders are refused. */
function founderOnly(actor: string | undefined, startupId: string): void {
  if (!actor) return;
  if (actor.startsWith("investor:")) throw new HttpError(403, "The Conductor speaks with founders for now; investor mode comes after B02");
  if (actor.startsWith("founder:") && actor.slice("founder:".length) !== startupId) throw new HttpError(403, "Not your startup");
}
