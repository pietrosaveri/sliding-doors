import { More, Quote } from "../app/kit";
import { useSession } from "../app/session";
import { killerLabel, VERDICT_LABEL } from "../lib/labels";
import type { StoryData } from "./data";
import type { Network } from "./layout";

export function Trajectory({ data, net, showSummary = true }: { data: StoryData; net: Network; showSummary?: boolean }) {
  const founder = useSession((s) => s.session?.role === "startup" && s.session.id === data.startupId);
  const direction = net.favoured;
  const lane = net.lanes.find((l) => l.kind === `future_${direction}`);
  const door = direction === "win" ? "open door" : "closed door";
  const relevant = data.whyNow.filter((v) => direction === "unclear" ||
    (direction === "lose" ? v.verdict === "still_alive" : v.verdict === "weaker" || v.verdict === "gone"));
  const categories = [...new Set(relevant.filter((v) => v.verdict !== "unclear").map((v) => killerLabel(v.category).toLowerCase()))];
  const growth = data.growthPct;
  return <section className="trajectory">
    <span className="badge">{data.sample ? "Sample trajectory" : "Current trajectory"}</span>
    {showSummary && <>
      <h2>{direction === "unclear" ? "No clear direction yet" : `Towards the ${door}`}</h2>
      {lane?.curve && <p>The {direction === "lose" ? "left" : "right"} branch follows the example of <strong>{lane.curve.twin}</strong>, which {direction === "lose" ? "reached the end of its track" : "continued operating"}.</p>}
      {categories.length > 0 && <p>{direction === "lose" ? "Market obstacles still present" : direction === "win" ? "Market obstacles that eased or disappeared" : "Market factors with evidence"}: <strong>{categories.join(", ")}</strong>.</p>}
    </>}
    {!data.whyNow.some((v) => v.verdict !== "unclear") && <p>The research has yet to establish which market obstacles have changed.</p>}
    {growth != null && <p>Monthly revenue {growth === 0 ? "was flat" : `${growth > 0 ? "grew" : "fell"} by ${Math.abs(growth).toLocaleString("en", { maximumFractionDigits: 1 })}%`}. {growth > 10 ? "This favours the open door." : growth < 0 ? "This favours the closed door." : "This adds no directional signal."}</p>}
    {direction === "unclear" && <p>The available signals give neither branch a clear lead.</p>}
    {founder && <a className="btn btn-primary btn-sm" href="#/app/launch?section=how-to-sell">See how to sell</a>}
    {data.whyNow.length > 0 && <More label="Market findings and sources">
      {data.whyNow.map((v, i) => <section key={i}>
        <h3>{killerLabel(v.category)} · {v.twin}</h3>
        <small>{VERDICT_LABEL[v.verdict]}</small>
        <p>{v.explanation}</p>
        {v.now.evidence.map((e, j) => <Quote key={j} e={e} />)}
        {v.then.evidence.length > 0 && <More label="Earlier evidence">{v.then.evidence.map((e, j) => <Quote key={j} e={e} />)}</More>}
      </section>)}
    </More>}
  </section>;
}
