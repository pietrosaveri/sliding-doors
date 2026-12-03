import { chromium } from "playwright";

/**
 * Completes a CREEM test-mode checkout with the "successful payment" test card.
 * Used by the live tests and to fire a sale during the demo without touching the browser.
 */
export async function testPurchase(checkoutUrl: string, buyer = { email: "buyer@example.com", name: "Test Buyer" }): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
    await page.goto(checkoutUrl, { waitUntil: "networkidle" });
    await page.fill("#email", buyer.email);
    await page.fill("#name", buyer.name);
    await page.click("button[type=submit]");
    // The card fields live in the payment provider's iframe and need real keystrokes.
    const card = page.frameLocator("iframe[src*='card-form']");
    await card.locator("input[name=number]").pressSequentially("4111111111111111", { delay: 20 });
    await card.locator("input[name=expirationDate]").pressSequentially("1230", { delay: 20 });
    await card.locator("input[name=cvv]").pressSequentially("123", { delay: 20 });
    await page.fill("input[name=cardHolderName]", buyer.name);
    await page.locator("button", { hasText: "Pay €" }).or(page.locator("button", { hasText: "Pay $" })).first().click();
    await page.waitForURL(/\/return/, { timeout: 60_000 });
  } finally {
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.argv[2];
  if (!url) {
    console.error("Usage: tsx scripts/test-purchase.ts <checkout-url>");
    process.exit(1);
  }
  await testPurchase(url);
  console.log("Paid");
}
