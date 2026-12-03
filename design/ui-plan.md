# UI plan: the scroll story

The new UI is one long page. A 3D world stays pinned to the screen while chapters of text scroll over it, and the scroll position drives time, the camera and the building of the tracks (like Apple's product pages). `?legacy` still opens the old dashboard until the redo is complete.

Code: `web/src/story/`. Assets: `design/astra-prompts.md`. Backend shapes: `API_CONTRACT.md`.

## How it works

| File | Job |
|---|---|
| `kit.ts` | The track kit: piece sizes and socket maths, identical to the Astra prompts (Batch A) |
| `layout.ts` | Turns `/curves` into a network of kit pieces: trunk, one lane per twin, our line, two futures. Pure functions, unit tested |
| `timeline.ts` | Chapters and `frameAt(scroll)`: for any scroll position, the month, every train's position, how much track is built and the camera |
| `scene/StoryScene.tsx` | Draws a frame: tracks drop in just ahead of the trains, trains run, labels, signals |
| `scene/placeholders.ts` | Stand-in geometry for the Astra assets, built from the same spec |
| `data.ts` | Loads one startup's story from the API; falls back to `dev/sample-story.json` (made-up twins, flagged "Sample data") |

### The network (what the tracks mean)

- **One trunk = the same idea.** Every line leaves from it through a switch. Our line is the trunk itself.
- **Twins that survived (alive, acquired) branch right; the others (dead, pivoted) branch left.** The twin most like us (`compare.closestTwin`) sits closest to our line.
- **Time runs forward:** month *m* is at the same distance on every lane, so trains of the same age are side by side.
- **Each lane bends with the twin's momentum** at that month (team size growth, open jobs, price moves, and the last year before shutting down). The momentum comes from Time Machine snapshots (`/curves` points).
- **A dead twin's lane ends in a buffer stop** at `endMonth`. Its train turns grey and the label shows the killer ("Stopped · No channel to customers").
- **Our line stops at our age** (`compare.ourMonth`) and splits into **two doors**:
  - the losing door, shaped like the closest dead twin; it ends where that twin ended;
  - the winning door, shaped like the best survivor.

  The door the evidence points to (why-now verdicts plus our growth) stays bright; the other fades.

### Chapters (scroll)

| Chapter | Screens | What happens | Data |
|---|---|---|---|
| hero | 1.1 | Our train at the home station, close up | startup name |
| idea | 1.6 | Camera pulls back; the trunk and the fan of switches build up; twin trains appear and roll to the month-0 line | `research.twins`, `/curves` |
| time | 4.2 | Months tick (counter bottom right); track pieces snap in ahead of each train; trains bend, stop, go grey | `/curves`, `research.killers` |
| us | 1.6 | Camera returns to our train at month N; why-now signals light up beside our track | `/compare`, `research.whyNow` |
| doors | 2.2 | Two futures build ahead of us, with ghost trains | `/compare`, why-now, `traction.growthPct` |

## When the Astra assets arrive

1. Put the `.glb` files in `web/public/models/`.
2. Add a loader (`useGLTF`) that takes each root by name, clones it and recolours the shared materials by name (`Body`, `Accent`, `RoofPanel`…).
3. Swap the placeholders component by component: tracks, then trains, then stations, then nature.
4. **Socket check on load:** read every track piece's `socket_out`/`socket_branch` and compare it with `kit.ts`. If an asset is off by more than 1 cm, log it, so a wrong export shows up at once instead of as gaps in the track.
5. **Performance:** about 300 track pieces. Draw them with one `InstancedMesh` per piece kind and material, not one object per piece.
6. **Painted panels:** draw names and numbers on canvas textures for `RoofPanel` (train and station names), ticket `Face`/`StubFace` (codename, fare, date) and `FlagCloth` (month markers).

## Next chapters to build (after the time-machine part)

| Chapter | Visual | Data / events |
|---|---|---|
| Live: a sale | A coin pops over our train; the train moves; a cargo wagon fills | SSE `sale`, `traction_updated` |
| Killer watch | A storm cloud over the door whose cause is back in the news | SSE `killer_signal`, `GET /startups/:id/watch` |
| Investors | Investor stations along our line; one rings when we cross its thesis | `GET /investors`, SSE `threshold_crossed` |
| The ticket | A ticket slides in from the sender: cream if the investor asks to board, pale blue if the startup invites. The fare shown is what paid for it (earned / plan allowance / 10 credits) | `POST /investors/:id/intro` or `POST /startups/:id/invite` [planned], stamp `issue`, wallets |
| The stamp | The receiver's stamper comes down: **BOARDED** (the investor boards our train) or **DECLINED** (the ticket stays spent). After 7 days of silence it flies back **RETURNED** | respond endpoints, stamps `accept` / `decline` / `return` (see design/tickets.md) |
| Funding | **FUNDED** stamp; a branch line from our track to each investor station; coins fly along it on every sale; the branch decouples at the cap | `POST /startups/:id/deals`, SSE `deal_opened`, `split_payout` (estimated), `deal_repaid` |

Live moments come from the event stream (`/api/events/stream`). The story never calls the slow research endpoints during the demo (see API_CONTRACT.md).

## Open questions

- Which demo startup? Its history step must run (Time Machine + Claude) so `/curves` has real points. Until then the story shows the sample.
- Should the investor and ticket chapters live in the same scroll page (one story), or in a second view after it?
