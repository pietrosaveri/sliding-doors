/**
 * Completes a CREEM test-mode checkout with the "successful payment" test card, in
 * a headless browser. Used by the demo-sale endpoint, the seed scripts and the live tests.
 *
 * Playwright is loaded only when a purchase runs, so the server starts without it.
 * Its browser must be installed once: `npx playwright install chromium`.
 */
export type Buyer = { email: string; name: string };
export type TestPurchase = (checkoutUrl: string, buyer?: Buyer) => Promise<void>;

export class BrowserMissingError extends Error {
  constructor() {
    super("Playwright's browser is missing. Install it once with: npx playwright install chromium");
  }
}

export const testPurchase: TestPurchase = async (checkoutUrl, buyer = { email: "buyer@example.com", name: "Test Buyer" }) => {
  const { chromium } = await import("playwright");
  let browser: Awaited<ReturnType<typeof chromium.launch>>;
  try {
    browser = await chromium.launch();
  } catch (err) {
    if (err instanceof Error && /Executable doesn't exist|playwright install/i.test(err.message)) throw new BrowserMissingError();
    throw err;
  }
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
};
