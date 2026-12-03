import { killerLabel, TWIN_STATUS, VERDICT_LABEL } from "../../lib/labels";
import { palette } from "../../lib/palette";
import { useResearch } from "../../state/store";
import { EvidenceList } from "../common";

function SampleNote() {
  const { sample } = useResearch();
  return sample ? <p className="sample-note">Sample data (dev fixture), not a real Scout result</p> : null;
}

export function SignalPanel({ index }: { index: number }) {
  const { research } = useResearch();
  const v = research?.whyNow?.[index];
  if (!v) return <p className="muted">Signal not found.</p>;
  return (
    <>
      <SampleNote />
      <p className="eyebrow">Why now · killer of {v.twin}</p>
      <h2>{killerLabel(v.category)}</h2>
      <p>
        <span className="verdict" style={{ background: palette.signal[v.verdict] }}>
          {VERDICT_LABEL[v.verdict]}
        </span>
      </p>
      <p className="lead">{v.explanation}</p>
      <p className="muted small">Indicator: {v.indicator}</p>
      <div className="then-now">
        <section>
          <h3>Then · {v.then.asOf.slice(0, 7)}</h3>
          <EvidenceList items={v.then.evidence} />
        </section>
        <section>
          <h3>Now</h3>
          <EvidenceList items={v.now.evidence} />
        </section>
      </div>
    </>
  );
}

export function TwinPanel({ name }: { name: string }) {
  const { research } = useResearch();
  const twin = research?.twins?.find((t) => t.name === name);
  if (!twin) return <p className="muted">Twin not found.</p>;
  const killers = research?.killers?.filter((k) => k.twin === name) ?? [];
  const verdicts = research?.whyNow?.filter((v) => v.twin === name) ?? [];
  const history = research?.history?.[name] ?? [];
  return (
    <>
      <SampleNote />
      <p className="eyebrow">Historical twin · ghost train</p>
      <h2>{twin.name}</h2>
      <p>
        <span className={`chip chip-${twin.status}`}>{TWIN_STATUS[twin.status]}</span>{" "}
        <span className="muted">
          {twin.startYear ?? "?"}–{twin.endYear ?? "today"}
        </span>
        {twin.url && (
          <>
            {" · "}
            <a href={twin.url} target="_blank" rel="noreferrer">
              website ↗
            </a>
          </>
        )}
      </p>
      <p className="lead">{twin.similarity}</p>
      <EvidenceList items={twin.evidence} />
      {killers.length > 0 && (
        <section className="block">
          <h3>What killed it</h3>
          {killers.map((k, i) => (
            <div key={i} className="killer">
              <strong>{killerLabel(k.category)}</strong>
              {k.diedAround && <span className="muted"> · around {k.diedAround.slice(0, 7)}</span>}
              <p>{k.explanation}</p>
              <EvidenceList items={k.evidence} />
            </div>
          ))}
        </section>
      )}
      {verdicts.length > 0 && (
        <section className="block">
          <h3>Is the killer still out there?</h3>
          {verdicts.map((v, i) => (
            <p key={i}>
              <span className="verdict" style={{ background: palette.signal[v.verdict] }}>
                {VERDICT_LABEL[v.verdict]}
              </span>{" "}
              {v.explanation}
            </p>
          ))}
        </section>
      )}
      {history.length > 0 && (
        <section className="block">
          <h3>As they were</h3>
          <ul className="history">
            {history.map((h) => (
              <li key={h.asOf + h.url}>
                <span className="mono">{h.asOf.slice(0, 7)}</span>
                <span>
                  {h.tagline && <em>“{h.tagline}”</em>}
                  {h.priceTiers.length > 0 && <span className="muted"> {h.priceTiers.map((p) => `${p.name} ${p.price}`).join(" · ")}</span>}
                  {h.teamSize !== null && <span className="muted"> · {h.teamSize} people</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
