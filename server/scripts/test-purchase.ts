/**
 * Pays a CREEM test-mode checkout with the test card (see src/clients/test-card.ts).
 * Fallback for firing a sale during the demo:
 *
 *   npm run buy -- <checkout-url>
 */
import { testPurchase } from "../src/clients/test-card.js";

export { testPurchase };

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.argv[2];
  if (!url) {
    console.error("Usage: tsx scripts/test-purchase.ts <checkout-url>");
    process.exit(1);
  }
  await testPurchase(url);
  console.log("Paid");
}
