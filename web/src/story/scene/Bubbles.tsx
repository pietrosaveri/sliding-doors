import { killerLabel, VERDICT_LABEL } from "../../lib/labels";
import type { StoryData } from "../data";
import type { Lane, Network } from "../layout";
import { Bubble, short, useClock } from "./Bubble";
import { twinAccent } from "./StoryScene";

/**
 * Every bubble of the train world (DOM, over the canvas). Each one sticks to
 * the <Anchor> with the same id in the scene; Scout's facts, kept short.
 */
export function Bubbles({ data, net }: { data: StoryData; net: Network }) {
  const twins = net.lanes.filter((l) => l.kind === "twin");
  return (
    <div className="bubble-layer">
      <OurBubble data={data} net={net} />
      {twins.map((lane, i) => (
        <TwinBubble key={lane.id} lane={lane} accent={twinAccent(i)} data={data} />
      ))}
      {twins
        .filter((l) => l.endMonth !== null)
        .map((lane) => (
          <StopBubble key={lane.id} lane={lane} data={data} />
        ))}
      <SignalBubbles data={data} />
      {net.lanes
        .filter((l) => l.kind === "future_win" || l.kind === "future_lose")
        .map((lane) => (
          <FutureBubble key={lane.id} lane={lane} />
        ))}
    </div>
  );
}

function OurBubble({ data, net }: { data: StoryData; net: Network }) {
  const chapter = useClock((s) => s.chapter);
  const closest = data.compare?.rows.find((r) => r.twin === data.compare?.closestTwin);
  return (
    <Bubble
      id="ours"
      tone="ours"
      label={chapter === "hero" ? data.name : `You · month ${net.ourMonth}`}
      title={data.name}
      lines={[
        `Verified MRR: €${Math.round(data.mrr / 100).toLocaleString("en")} (CREEM)`,
        data.compare?.closestTwin ? `Closest twin at your age: ${data.compare.closestTwin}` : null,
        closest?.priceGapPct != null ? `You charge ${Math.abs(Math.round(closest.priceGapPct))}% ${closest.priceGapPct >= 0 ? "more" : "less"} than they did` : null,
      ]}
      note="Coins in your cart: your real sales."
    />
  );
}

function TwinBubble({ lane, accent, data }: { lane: Lane; accent: string; data: StoryData }) {
  const chapter = useClock((s) => s.chapter);
  const month = useClock((s) => s.month);
  if (chapter === "hero") return null;
  const curve = lane.curve!;
  const twin = data.twins.find((t) => t.name === lane.label);
  const killer = data.killers.find((k) => k.twin === lane.label);
  const stopped = lane.endMonth !== null && month >= lane.endMonth && chapter !== "idea";
  const point = [...curve.points].reverse().find((p) => p.month <= month);
  const status = stopped
    ? curve.status === "acquired"
      ? `Acquired around month ${lane.endMonth}`
      : `Stopped around month ${lane.endMonth}${killer ? ` · ${killerLabel(killer.category)}` : ""}`
    : curve.status === "acquired"
      ? "Acquired: the line runs on under new owners"
      : curve.status === "alive"
        ? "Still running today"
        : `Month ${month} of its life`;
  return (
    <Bubble
      id={lane.id}
      tone={stopped ? "dead" : "twin"}
      dot={stopped ? undefined : accent}
      label={lane.label}
      title={lane.label}
      lines={[status, point?.tagline && chapter !== "idea" ? `“${short(point.tagline, 70)}” (${point.asOf.slice(0, 7)})` : null, twin ? short(twin.similarity, 100) : null]}
      sources={[...(twin?.evidence ?? []), ...(point ? [{ url: point.source }] : [])]}
      note="Coins in the cart: estimated from team size and prices on their site."
    />
  );
}

/** On the buffer stop, once the twin got there: why it stopped. */
function StopBubble({ lane, data }: { lane: Lane; data: StoryData }) {
  const chapter = useClock((s) => s.chapter);
  const month = useClock((s) => s.month);
  if (chapter === "hero" || chapter === "idea" || month < (lane.endMonth ?? Infinity)) return null;
  const k = data.killers.find((x) => x.twin === lane.label);
  return (
    <Bubble
      id={`stop:${lane.label}`}
      tone="dead"
      label={lane.status === "acquired" ? "Acquired" : k ? killerLabel(k.category) : "Stopped"}
      title={lane.status === "acquired" ? `${lane.label} was acquired` : `Why ${lane.label} stopped`}
      lines={[k ? short(k.explanation, 150) : "No sourced cause found.", k?.diedAround ? `Around ${k.diedAround.slice(0, 7)}` : null]}
      sources={k?.evidence}
    />
  );
}

function SignalBubbles({ data }: { data: StoryData }) {
  const chapter = useClock((s) => s.chapter);
  if (chapter !== "us" && chapter !== "doors") return null;
  const tone = { gone: "good", weaker: "warn", still_alive: "bad", unclear: "neutral" } as const;
  return (
    <>
      {data.whyNow.map((v, i) => (
        <Bubble
          key={i}
          id={`signal:${i}`}
          tone={tone[v.verdict]}
          label={`${killerLabel(v.category)}: ${VERDICT_LABEL[v.verdict].toLowerCase()}`}
          title={`${killerLabel(v.category)} (${v.twin})`}
          lines={[short(v.explanation, 160)]}
          sources={[...v.then.evidence.slice(0, 1), ...v.now.evidence.slice(0, 1)]}
          note="Then: the web when the twin stopped. Now: the last 18 months."
        />
      ))}
    </>
  );
}

function FutureBubble({ lane }: { lane: Lane }) {
  const chapter = useClock((s) => s.chapter);
  if (chapter !== "doors") return null;
  const lose = lane.kind === "future_lose";
  return (
    <Bubble
      id={lane.id}
      tone={lose ? "bad" : "good"}
      label={lane.label}
      title={lose ? "The closed door" : "The open door"}
      lines={[lose ? `Shaped like ${lane.curve?.twin ?? "the twins that stopped"}: it stops around month ${lane.endMonth}.` : `Shaped like ${lane.curve?.twin ?? "the survivors"}: it keeps running.`]}
    />
  );
}
