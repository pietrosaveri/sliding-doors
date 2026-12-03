/**
 * Gives every investor without credits a credit pack, by paying the platform's
 * CREEM checkout with the test card. Investors need credits to pay the intro
 * fare on their ticket.
 *
 *   npm start            # in another terminal
 *   npm run credits -- [--api http://localhost:8787]
 */
import { testPurchase } from "./test-purchase.js";

export async function buyCreditsForAll(api: string): Promise<void> {
  const get = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(api + path, init);
    const json = await res.json();
    if (!res.ok) throw new Error(`${path} → ${res.status}: ${JSON.stringify(json)}`);
    return json as T;
  };
  const investors = await get<{ id: string; name: string }[]>("/api/investors");
  for (const inv of investors) {
    const { credits } = await get<{ credits: number | null }>(`/api/investors/${inv.id}/wallet`);
    if (credits !== null) {
      console.log(`${inv.name}: already has ${credits} credits`);
      continue;
    }
    const { checkoutUrl } = await get<{ checkoutUrl: string }>(`/api/investors/${inv.id}/credits/checkout`, { method: "POST" });
    await testPurchase(checkoutUrl, { email: `${inv.id.slice(0, 8)}@investors.example.com`, name: inv.name });
    // The server grants the credits when it pulls CREEM's checkout.completed (every few seconds).
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const after = await get<{ credits: number | null }>(`/api/investors/${inv.id}/wallet`);
      if (after.credits !== null) {
        console.log(`${inv.name}: ${after.credits} credits`);
        break;
      }
      if (i === 19) throw new Error(`${inv.name}: credits not granted yet; is the server running and polling CREEM?`);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf("--api");
  await buyCreditsForAll(i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : "http://localhost:8787");
}
