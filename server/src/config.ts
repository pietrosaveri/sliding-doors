import { z } from "zod";
import { DEFAULT_TICKET_TTL_HOURS } from "./domain/ticket.js";

const Env = z.object({
  /** Investors don't answer in the app: a startup's invitation is accepted as soon as it is sent. Set to "false" to let investors answer. */
  AUTO_ACCEPT_INVITES: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  TICKET_TTL_HOURS: z.coerce.number().positive().default(DEFAULT_TICKET_TTL_HOURS),
  PORT: z.coerce.number().default(8787),
  DATABASE_PATH: z.string().default("../.data/app.db"),
  /** Public base URL of this server; when set, CREEM webhooks are delivered over HTTP instead of polled. */
  PUBLIC_URL: z.string().url().optional(),
  /** "test" uses test-api.creem.io (sandbox stores, test cards); "prod" uses api.creem.io. */
  CREEM_MODE: z.enum(["test", "prod"]).default("test"),
  /** The platform's CREEM store sells credit packs and Season tickets. In test mode a sandbox is created when unset. */
  PLATFORM_CREEM_API_KEY: z.string().optional(),
  PLATFORM_CREEM_STORE_ID: z.string().optional(),
  /** Without a key, Keenable search and fetch use the keyless public endpoints (1,000 requests/hour per IP). */
  KEENABLE_API_KEY: z.string().optional(),
  /** Claude is used for reasoning; the SDK also accepts ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile. */
  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default("claude-opus-5-5"),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return Env.parse(env);
}
