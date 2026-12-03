# TODO

Known issues we've decided to handle later. Add the date and who found it.

## The story's "doors" can contradict the deal risk

*Found 3 Dec 2026 (Sebastiano). Waiting for the UI team.*

**Problem.** The scroll story picks the bright door with its own score (`favoured()` in `web/src/story/layout.ts`): `gone` +1, `weaker` +0.5, `still_alive` −1, `unclear` 0, plus growth. The backend prices deals with a different, conservative policy (`riskFromWhyNow` in `server/src/domain/deal.ts`, B04): unsupported verdicts (`unclear` or `insufficientEvidence`) count against the startup.

**Example.** Verdicts `[gone, unclear, unclear]` with 20% growth: the story shows the open door, while `POST /startups/:id/offer` says **high** risk. A jury could notice.

**Fix (backend half ready).** `GET /startups/:id` returns `risk` (`low` / `medium` / `high`, `null` for investors who can't see the research), computed by the same function as `/offer`. The story should use it instead of scoring the verdicts itself:
- `low` → winning door, `high` → losing door, `medium` or `null` → split.
- Pass `detail.risk` from `story/data.ts` into `buildNetwork`, replacing `whyNow` / `growthPct` in `favoured()`.
- Add `"risk": "medium"` to `dev/sample-story.json` (what the backend policy gives for its verdicts).

Side effects to agree on: growth would no longer move the doors (the backend policy is about evidence only), and the sample story would show the split door instead of the open one.
