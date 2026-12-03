import { createSandbox, creemClient, type CreemMode } from "./clients/creem.js";
import { WATCHED_EVENTS, type CreemGateway } from "./clients/creem-gateway.js";
import { AgentDesk, type PlatformStore } from "./agents/agent-desk.js";
import type { Store } from "./store.js";

const PLATFORM_EVENTS = [...WATCHED_EVENTS, "subscription.active"] as const;

/** Creates or upgrades the platform's CREEM store for credit packs and Season tickets. */
export async function ensurePlatformStore(
  store: Store,
  creem: CreemGateway,
  opts: { mode: CreemMode; publicUrl?: string; apiKey?: string; storeId?: string },
): Promise<PlatformStore> {
  let platform = store.getSetting<PlatformStore>("platform_store");
  if (!platform) {
    const account = opts.apiKey && opts.storeId ? { apiKey: opts.apiKey, storeId: opts.storeId } : await createSandbox();
    const creditsProductId = await AgentDesk.ensureProduct(creemClient(account.apiKey, opts.mode));
    const hook = await creem.createWebhook(account.apiKey, opts.publicUrl ? { url: `${opts.publicUrl}/api/webhooks/creem-platform` } : { cli: true }, PLATFORM_EVENTS);
    platform = { apiKey: account.apiKey, storeId: account.storeId, webhookId: hook.id, webhookSecret: hook.secret, creditsProductId, seasonProductIds: {} };
    store.setSetting("platform_store", platform);
  }
  const sdk = creemClient(platform.apiKey, opts.mode);
  if (!platform.seasonProductIds) {
    // Upgrade the existing webhook in place so pending deliveries keep their endpoint.
    const hook = await sdk.webhooks.get({ id: platform.webhookId });
    const events = [...new Set([...hook.events, ...PLATFORM_EVENTS])];
    await sdk.webhooks.update({ id: hook.id, updateWebhookRequestEntity: { events } });
    await AgentDesk.updatePackDescription(sdk, platform.creditsProductId);
    platform.seasonProductIds = {};
    store.setSetting("platform_store", platform);
  }
  for (const side of ["founder", "investor"] as const) {
    if (platform.seasonProductIds?.[side]) continue;
    const id = await AgentDesk.ensureSeasonProduct(sdk, side);
    platform.seasonProductIds = { ...platform.seasonProductIds, [side]: id };
    store.setSetting("platform_store", platform);
  }
  return platform;
}
