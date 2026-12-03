import { describe, expect, it } from "vitest";
import { RateLimiter } from "../../src/clients/keenable.js";

describe("RateLimiter", () => {
  it("lets 10 calls through per second and makes the 11th wait for the window", async () => {
    let t = 0;
    const waits: number[] = [];
    const limiter = new RateLimiter(10, 1000, () => t, async (ms) => { waits.push(ms); t += ms; });
    const started: number[] = [];
    await Promise.all(Array.from({ length: 25 }, () => limiter.acquire().then(() => started.push(t))));
    expect(started.filter((s) => s < 1000)).toHaveLength(10);
    expect(started.filter((s) => s >= 1000 && s < 2000)).toHaveLength(10);
    expect(started.filter((s) => s >= 2000)).toHaveLength(5);
    // No one-second window ever holds more than 10 starts.
    for (const s of started) expect(started.filter((x) => x >= s && x < s + 1000).length).toBeLessThanOrEqual(10);
    expect(waits.every((w) => w > 0)).toBe(true);
  });
});
