# The Conductor: a voice narrator for Sliding Doors

**Status:** backend v1 built on 3 Dec 2026 (`server/src/agents/conductor.ts`, `narration.ts`, `http/routes/voice.ts`), with offline tests and one live run against real Claude and Keenable. The UI part (§5.3) is not built and needs the UI team's agreement. **The exact endpoint shapes are in [API_CONTRACT.md](../API_CONTRACT.md#voice-the-conductor-pietro)**; where this design differs, the contract wins.

**What v1 changed from the design below:**
- **Fewer round trips.** A compact "board" (twins, killers, signals, traction, prices, investors, deals) is sent to Claude with the question, so most answers need one model call. Claude has 4 tools: `speak` (the answer, with scene commands per segment and sources), `get_twin_at`, `compare_with_twins`, `search_web_now`. The scene moves are part of `speak`, not separate tools.
- **Scene commands in v1:** `focus_twin`, `highlight_signal`, `set_year`, `play_history`, `follow_train`, `open_office`, `ring_station`, `reset_camera`. Sources come as separate `source` events, not a `show_source` command. `switch_view` is left for investor mode.
- **Not in v1:** investor mode (waits for B02), voice-confirmed intros (`confirm` event), `read_page`, Claude-written narration (all narration lines are fixed text).
- **Limits:** at most 4 model calls and 2 web searches per turn; tools are switched off on the last call, so a turn always ends with an answer. Conversations live in memory for 30 minutes.
- **Model:** `claude-opus-5-5` at `low` effort, with the server-side refusal fallback; change it with `CONDUCTOR_MODEL` / `CONDUCTOR_EFFORT`.

**Live run, 3 Dec** (`server/test/live/conductor.live.test.ts`, made-up test data, 3 turns):

| Question | First word after | What came back |
|---|---|---|
| "What killed TestTwin, and is that still a problem?" | 3.9 s | 2 segments (`focus_twin`, then `highlight_signal`), 3 grounded sources |
| "What were they charging in 2021?" (follow-up) | 3.9 s | Called `get_twin_at`; `set_year 2021` + `focus_twin`; the 2021 price, with its quote |
| "Anything in the news this week about…?" | 1.3 s filler, 6.1 s answer | `status` "Checking the web…", then a live Keenable answer with 2 grounded sources |

**In one line:** a voice assistant inside the train world. You ask it things out loud, it answers out loud, and the 3D scene moves to whatever it's talking about. It also speaks up by itself when something important happens, such as a sale, an investor alert or a killer coming back.

The style we want is a calm, slightly witty personal assistant in the style of Iron Man's AI butler. It knows the whole board, speaks briefly and gives facts. It can also tell you what you didn't ask but should know. We call it **the Conductor** (it runs the trains). We don't use the film character's name, voice or lines.

---

## 1. Why

| Problem today | What the Conductor changes |
|---|---|
| The research is deep (twins, killers, Why now, history, curves) but it sits behind clicks and side panels. In a 90-second demo nobody has time to click through it | You ask "what killed them?" and get the answer in one sentence, with a source on screen |
| The live moments (a sale, a threshold alert, a match) are animations with a toast. They're easy to miss | The Conductor says them: "First sale. Nine euros. Aurora Angels just noticed you." |
| The project is less agentic than its name suggests. The "agents" are fixed pipelines (see §4) | The Conductor is a real agent: Claude decides which tools to call, in what order, and when it has enough to answer |
| Keenable's voice support (`realtime` search mode and its voice integrations) is unused | It's at the core of the feature: live web follow-ups while the user waits for a spoken answer |

**Sponsor fit.** Keenable built `realtime` search for exactly this: an agent that searches *while someone is waiting for a spoken answer*. CREEM has no voice feature. The Conductor still reads CREEM data (verified traction, sales, credits, splits), so both sponsors appear in every answer.

---

## 2. What it does

### 2.1 Two ways it speaks

1. **Answers (push-to-talk).** Hold the mic button (or the space bar), ask, let go. It answers in 1–3 sentences, the scene moves, and the sources appear in a small caption card.
2. **Narration (proactive).** When a live event arrives on the event stream, the Conductor says one short line about it. A mute toggle turns this off.

### 2.2 What a founder can ask

| Question | What it does |
|---|---|
| "Who tried this before us?" | Lists the twins. Each ghost train pulses as it's named |
| "What killed Pear?" | Gives the cause with a quote from the post-mortem. The camera moves to the broken end of that ghost track |
| "Is that still a problem today?" | Reads the Why now verdict and contrasts the quote from then with today's. The signal lights up. If asked "anything new?", it runs a fresh Keenable `realtime` search |
| "What were they charging in 2021?" | Moves the time slider to 2021. The price billboards change while it speaks |
| "How are we doing against them?" | Uses `/compare`: "You're at month 2. At this age Pear had 40 people and charged nine dollars." |
| "Why these prices?" | Explains the launch plan's rationale, citing the twins it's based on |
| "Who should I pitch?" | Investors who backed the surviving twins (F16), and investors on the platform whose thesis we're close to |

### 2.3 What an investor can ask

| Question | What it does |
|---|---|
| "Anything crossing my thesis?" | Reads the anonymous feed, using **codenames only** until a match |
| "Tell me about Fjord Line." | Gives the verified traction, the Why now summary and the risk. The camera moves to that train in the network view |
| "Request an intro." | Asks first: *"That's 10 credits from your wallet. Shall I?"* It acts only after a clear yes |
| "How much have I got back?" | Repayment progress on their deals, labelled **estimated** (B09) |

### 2.4 Narration lines (proactive)

| Event | Example line | Who hears it |
|---|---|---|
| `sale` | "Sale. Nineteen euros, Pro plan. MRR is now fifty-six." | Founder |
| `threshold_crossed` | "You just crossed Aurora Angels' line. They'll see you, anonymously." | Founder and that investor |
| `intro_requested` | "Aurora Angels paid for a ticket to your train. Your call." | Founder |
| `matched` | "Both sides said yes. Windows clearing." | Both |
| `deal_opened` | "Syndicate is live. Three investors, eight percent of revenue, capped at 1.2×." | Founder |
| `split_payout` | "That sale paid out to three stations, estimated." | Both |
| `deal_repaid` | "Aurora Angels hit their cap. The branch decouples." | Both |
| `killer_signal` | "Heads up. Something about reimbursement in Germany just moved. Want the details?" | Founder (and funders) |
| `research_done` | "Research is in. Five twins, two of the killers are gone." | Founder |

Lines for frequent events (`sale`, `split_payout`) are **templates** with no Claude call, so they're instant and free. Lines for rare or unclear events (`killer_signal`, `research_done`) go through Claude to sum them up in one line.

---

## 3. Automatic animation on the site

The key idea: **the Conductor drives the scene while it talks.** Claude calls "scene tools", and the server passes each call to the browser as a scene command. Every command maps to something the UI already has, so nothing in the 3D world needs rebuilding.

### 3.1 Scene commands

| Command | Payload | What happens on screen | Built on (already in `web/`) |
|---|---|---|---|
| `focus_twin` | `{ twin }` | Camera moves to that ghost train; it pulses; its side panel opens | `select({ kind: "twin", name })` + `focusCamera()` in `scene/shared.ts` |
| `highlight_signal` | `{ index }` | Camera moves to the signal post; its light flashes in its verdict colour | `select({ kind: "signal", index })` |
| `set_year` | `{ year, animate: true }` | The time slider moves to that year over ~1.5 s; billboards, ghost positions and season change with it | `set({ year })` (the slider's play loop already animates `year`) |
| `play_history` | `{ from?, to? }` | Plays the twins' timeline like the slider's ▶ button | `TimeSlider` play logic |
| `follow_train` | `{ seconds }` | Camera follows our train | `cameraIntent.followTrain` |
| `open_panel` | `Selection` | Opens a side panel (office/price tiers, milestone, investor station, profile) | `select(...)` |
| `ring_station` | `{ investorId }` | That investor station rings its bell | `fx.bells` |
| `switch_view` | `{ view: "founder" \| "investor" }` | Switches between the close-up line and the network map | `set({ view })` |
| `show_source` | `{ url, quote, capturedAt? }` | A caption card with the quote and a link, bottom-left | new small UI component |
| `reset_camera` | `{}` | Back to the default framing | `cameraIntent` |

### 3.2 Timing: speech and motion together

- The answer is streamed as **segments**. Each segment is a sentence plus any scene commands that belong to it: `{ say: "Pear died in 2023.", scene: [{ focus_twin: "Pear Therapeutics" }] }`.
- The browser runs a segment's scene commands **just before it starts speaking that sentence**. The camera move (~0.8 s glide) lands while the sentence is spoken.
- **Subtitles:** the sentence being spoken is shown as a caption, which helps in a noisy demo hall and for accessibility.
- **The user always wins:** any drag, zoom or click cancels the Conductor's camera control (the `CameraRig` already does this) and stops it speaking.
- **A choreographed example** ("Is what killed them still out there?"):
  1. `switch_view founder` → `reset_camera` → *"Three causes killed your twins."*
  2. `highlight_signal 0` (green) → *"Reimbursement: gone. Germany now pays for apps like yours."* + `show_source`
  3. `set_year 2021` → billboards rewind → *"In 2021 nobody paid."*
  4. `set_year today` → `highlight_signal 2` (red) → *"Distribution is still the problem. That's the one to watch."*

### 3.3 Visual state of the Conductor itself

A small round mic orb in the bottom bar, next to the time slider. It has four states: **idle** (dim), **listening** (pulses with the mic level), **thinking** (slowly turning ring, plus a spoken filler like "One moment" if a tool call takes over ~1 s), **speaking** (waveform). The caption and source cards appear above it.

---

## 4. Why this makes the project more agentic

Today every "agent" in `server/src/agents/` is a **fixed pipeline**: code decides each step, and Claude is called with one prompt and asked for JSON in a fixed shape (`llm.ts` sends no tools). Claude never chooses an action.

| | Today (Scout, Launcher, …) | The Conductor |
|---|---|---|
| Who decides the next step | Our code, always the same order | Claude, per question |
| Tools | None | Our data tools, Keenable `realtime` search and fetch, scene tools, guarded actions (intro) |
| Loop | One call → JSON | A loop: call a tool → read the result → call another tool or answer |
| When it stops | When the pipeline ends | When Claude has enough evidence to answer |
| Acts on the world | Only via code paths | Yes, within guardrails: moves the scene, and spends credits after confirmation |
| Acts on its own | Background jobs only | Narrates live events unprompted |

So the Conductor becomes the project's first **real agent loop**, and it sits on top of the existing pipelines rather than replacing them: the slow, expensive research stays precomputed and cached, and the Conductor reads it. Its own reasoning happens at question time, which is when the user sees it.

If it works well, the same tool-loop code is the starting point for making Scout itself agentic later (Claude choosing its own searches and Time Machine reads).

---

## 5. How we integrate it

### 5.1 Architecture

```
 Browser (web/)                                Server (server/)
 ┌───────────────────────────────┐            ┌──────────────────────────────────────────┐
 │ Mic orb ── speech-to-text ────┼─ text ───▶ │ POST /api/voice/turn                       │
 │                               │            │   Claude tool loop (agents/conductor.ts)   │
 │ Speech out ◀── say ───────────┼◀─ stream ─ │     ├─ data tools → store (cached research,│
 │ Scene runner ◀── scene ───────┤  (SSE)     │     │   traction, feed, compare, deals)    │
 │ Caption + source card ◀── src─┤            │     ├─ web tools → Keenable realtime       │
 │                               │            │     ├─ scene tools → passed to the browser │
 │ Event stream ─ narration ─────┼─ event ──▶ │     └─ action tools → intro (confirmation) │
 │                               │            │ POST /api/voice/narrate (line per event)   │
 └───────────────────────────────┘            └──────────────────────────────────────────┘
```

### 5.2 Server (backend team)

**New files** (following the BACKEND_TASKS rules: a new route file, one registration line in `createApp`):
- `server/src/agents/conductor.ts`: the tool loop
- `server/src/http/routes/voice.ts`: the endpoints

**Endpoints** (to add to `API_CONTRACT.md` in the same commit):

`POST /api/voice/turn` body `{ text, conversationId?, context: { view, startupId, investorId, selection, year } }` → a stream of Server-Sent Events:

| Event | Data |
|---|---|
| `segment` | `{ say: string, scene: SceneCommand[] }` |
| `source` | `{ url, quote, capturedAt }` (one per cited fact) |
| `confirm` | `{ action: "request_intro", startupId, credits: 10, token }` (the browser shows it; the next spoken "yes" sends `{ confirmToken }`) |
| `done` | `{ conversationId }` |
| `error` | `{ error }` |

`POST /api/voice/narrate` body `{ eventId }` → `{ say, scene }`. Uses a template where one exists, otherwise one short Claude call.

**Tools given to Claude:**

| Tool | Reads or does | Cost |
|---|---|---|
| `get_overview` | Startup summary, traction, which research steps exist | free (DB) |
| `get_twins` / `get_killers` / `get_why_now` | Cached research | free |
| `get_twin_at` `{ twin, year }` | The stored snapshot closest to that year (prices, team, tagline) | free |
| `get_compare` | `/compare` result | free |
| `get_launch_plan` | Tiers and rationale | free |
| `get_feed` (investor) | Anonymous feed, codenames only | free |
| `get_deals` | Deals and estimated repayment | free |
| `search_web_now` `{ query }` | Keenable search, `mode: "realtime"`, 5 results (`KeenableClient.search` already supports the mode) | 1 Keenable call |
| `read_page` `{ url }` | Keenable fetch, capped length | 1 Keenable call |
| scene tools (§3.1) | Passed to the browser, no server effect | free |
| `request_intro` `{ startupId }` | **Never runs directly.** Returns a `confirm` event; runs only with the confirmation token | 10 credits |

**Rules the server enforces (not left to the prompt):**
- **Sources:** every `show_source` quote is checked against the tool results of this turn with the existing `groundEvidence()` (`domain/evidence.ts`). Quotes that don't match are dropped. The system prompt tells Claude to state numbers only from tool results.
- **Anonymity:** tools run as the caller (`X-Actor`, B02), so an investor's Conductor cannot learn a name before a match. **Depends on B02.**
- **Money:** anything that spends credits or opens or changes a deal needs a confirmation token. Opening deals is out of scope for voice in v1.
- **No slow research:** the Conductor cannot start `research/run`, `history`, SELECT or backtests. If research is missing, it says so.
- **Limits per turn:** at most 4 tool calls and 2 web searches; answers under ~60 words.

**Model and speed.** A spoken turn should start talking within ~1.5–2 s. Use a faster model than the research pipelines, or Opus at `low` effort; measure both on the demo laptop. Stream the first sentence as soon as it's ready, and say a filler line ("Checking the archive…") when a tool call is slow.

### 5.3 Browser (UI team)

| Piece | Where | Notes |
|---|---|---|
| Mic orb + push-to-talk (space bar) | `ui/BottomBar.tsx`, new `ui/Conductor.tsx` | States from §3.3 |
| Speech-to-text | Browser Web Speech API (`SpeechRecognition`) | Free, no key. Works in Chrome; test on the demo machine and the hall's network |
| Speech out | Browser `speechSynthesis` for v1 | If it sounds too robotic, switch to Gradium (Keenable's voice partner) for streaming TTS |
| Scene runner | new `lib/conductor.ts` | Turns `SceneCommand`s into `select`, `set`, `focusCamera`, `pushFx` calls; cancels on user input |
| Caption and source cards | new `ui/Caption.tsx` | Same look as the existing toasts and side panel |
| Narration | `hooks/useEventStream.ts` | For events in §2.4, call `/voice/narrate` and queue the line; never talk over a user's question |
| Mute toggle | HUD | Mutes narration only; push-to-talk still works |

### 5.4 Fallbacks for the demo
- **No microphone / loud hall:** a text box in the same orb; type the question, the answer is still spoken and animated.
- **Claude slow or down:** narration templates still work (no Claude call). For questions, show "The Conductor is offline" and keep the normal UI.
- **Scripted rehearsal path:** the demo questions are known in advance, so rehearse them; answers come from cached research, so they're stable.

---

## 6. Scope and plan

| Phase | What | Effort (rough) |
|---|---|---|
| **v1: demo** | Founder questions (read-only tools + scene tools), narration templates for `sale`, `threshold_crossed`, `matched`, `split_payout`, browser speech in and out, captions | Backend ~3–4 h, UI ~3–4 h |
| v2 | Keenable `realtime` follow-ups, investor mode with codename-only tools, Claude narration for `killer_signal` | ~half a day |
| v3 | Voice-confirmed intro, Gradium voice, conversation memory across turns | later |

**Order relative to the backlog:** P0 items (B01, B02, B04, B05) and the B10 rehearsal come first. Investor mode needs B02. v1 founder mode doesn't depend on any open item and can be built in parallel.

**Ownership:** backend: `agents/conductor.ts`, `routes/voice.ts`, contract update. UI team: everything in §5.3.

## 7. Open questions
1. ~~Does our Keenable key have `realtime` mode turned on?~~ **Yes, checked 3 Dec 2026:** `mode: "realtime"` returns 200 with results. Measured from the laptop, 5 results: realtime 0.40–0.91 s, pro 0.44–0.88 s (round trip, including network). Search is not the slow part of a spoken turn; Claude is.
2. Which model and effort give a first spoken word under 2 s on the demo laptop? **Measured 3 Dec:** Opus 5.5 at `low` effort takes ~3.9 s for a board answer and ~6 s with a web search. Options: stream the first segment as soon as it's written (needs a streaming loop), a faster model via `CONDUCTOR_MODEL` (team's call: it may cost answer quality), and in the UI an instant "mm, let me see" filler on release of the mic button.
3. Narration on by default during the demo, or only after the first sale?
4. Language: English only for the demo?
5. Voice: is the browser's built-in voice good enough on stage, or do we need Gradium?
