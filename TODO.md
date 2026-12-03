# TODO

Known issues we've decided to handle later. Add the date and who found it.

## The story's "doors" can contradict the deal risk

*Found 3 Dec 2026 (Sebastiano). Waiting for the UI team.*

**Problem.** The scroll story picks the bright door with its own score (`favoured()` in `web/src/story/layout.ts`): `gone` +1, `weaker` +0.5, `still_alive` −1, plus growth, with thresholds at ±0.5. The backend prices deals with a different policy (`assessRisk` in `server/src/domain/deal.ts`, updated 3 Dec): it also counts **twins still operating** (+1 each, at most 2), ignores growth, uses thresholds at ±1, and says `high` when there is no sourced signal at all.

**Examples** (checked against the policy of 3 Dec):
- One market cause still alive and two twins still operating: the backend says **low** risk (−1 + 2 = 1), while the story shows the **closed** door (−1).
- No sourced verdicts yet: the backend says **high**, while the story shows the split door.

A jury could notice the door and the offer disagreeing.

**Fix (backend half ready).** `GET /startups/:id` returns `risk` (`low` / `medium` / `high`, `null` for investors who can't see the research), computed by the same function as `/offer` (`assessRisk`). The story should use it instead of scoring the verdicts itself:
- `low` → winning door, `high` → losing door, `medium` or `null` → split.
- Pass `detail.risk` from `story/data.ts` into `buildNetwork`, replacing `whyNow` / `growthPct` in `favoured()`.
- Add a `risk` to `dev/sample-story.json`: what `assessRisk` gives for its verdicts and twins.

Side effects to agree on: growth would no longer move the doors (the backend policy is about evidence only). Recheck what the sample story shows under the backend policy before setting its `risk`.
