import { createSandbox, creemClient, type CreemMode } from "./clients/creem.js";
import type { CreemGateway } from "./clients/creem-gateway.js";
import { AgentDesk, type PlatformStore } from "./agents/agent-desk.js";
import type { Store } from "./store.js";

/**
 * The platform's own CREEM store (where investors buy agent credits). Created
 * once as a sandbox in test mode, or taken from PLATFORM_CREEM_* settings, and
 * remembered in the database.
 */
export async function ensurePlatformStore(
  store: Store,
  creem: CreemGateway,
  opts: { mode: CreemMode; publicUrl?: string; apiKey?: string; storeId?: string },
): Promise<PlatformStore> {
  const saved = store.getSetting<PlatformStore>("platform_store");
  if (saved) return saved;

  const account = opts.apiKey && opts.storeId ? { apiKey: opts.apiKey, storeId: opts.storeId } : await createSandbox();
  const creditsProductId = await AgentDesk.ensureProduct(creemClient(account.apiKey, opts.mode));
  const hook = await creem.createWebhook(account.apiKey, opts.publicUrl ? { url: `${opts.publicUrl}/api/webhooks/creem-platform` } : { cli: true });
  const platform: PlatformStore = { ...account, webhookId: hook.id, webhookSecret: hook.secret, creditsProductId };
  store.setSetting("platform_store", platform);
  return platform;
}
