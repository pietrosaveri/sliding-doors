import { describe, expect, it } from "vitest";
import { ClaudeLlm } from "../../src/agents/llm.js";
import { buildCurves } from "../../src/agents/curves.js";
import { Scout } from "../../src/agents/scout.js";
import { KeenableClient } from "../../src/clients/keenable.js";

/**
 * The research agents against real Claude and real Keenable (Time Machine needs
 * KEENABLE_API_KEY with access). Uses a neutral company, not a demo candidate,
 * and few calls: about 6 model calls in total.
 */
const key = process.env.KEENABLE_API_KEY;
const hasClaude = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const scout = () => new Scout(new KeenableClient(key), new ClaudeLlm(process.env.CLAUDE_MODEL));

describe.runIf(key && hasClaude)("Research live", () => {
  it("reads a site's history with Time Machine: grounded facts per moment, then a curve", async () => {
    const twin = { name: "Basecamp", url: "https://basecamp.com", status: "alive" as const, startYear: 2004, endYear: null, similarity: "x", evidence: [] };
    const history = await scout().twinHistory(twin, { snapshots: 2 });
    console.log(JSON.stringify(history, null, 2).slice(0, 3000));
    expect(history.snapshots.length + history.skipped.length).toBeGreaterThan(0);
    for (const s of history.snapshots) {
      expect(s.evidence.length).toBeGreaterThan(0);
      expect(s.sources.length).toBeGreaterThan(0);
    }
    const curves = buildCurves([twin], { Basecamp: history.snapshots });
    if (history.snapshots.length) expect(curves.twins[0]!.points).toHaveLength(history.snapshots.length);
  }, 300_000);

  it("judges a cause of failure then vs now, with quotes on both sides or 'unclear'", async () => {
    const killer = {
      twin: "Pear Therapeutics",
      category: "nobody_pays" as const,
      explanation: "US insurers would not reimburse prescription digital therapeutics.",
      diedAround: "2023-04-07",
      evidence: [],
    };
    const v = await scout().whyNow(killer, { name: "Test", oneLiner: "A prescription app for insomnia", sector: "Digital health" }, "2023-01-01");
    console.log(JSON.stringify(v, null, 2).slice(0, 3000));
    if (v.insufficientEvidence) expect(v.verdict).toBe("unclear");
    else {
      expect(v.then.evidence.length).toBeGreaterThan(0);
      expect(v.now.evidence.length).toBeGreaterThan(0);
    }
  }, 300_000);
});
