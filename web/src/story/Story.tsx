import { Canvas } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import { killerLabel } from "../lib/labels";
import { loadStory, type StoryData } from "./data";
import { buildNetwork, type Network } from "./layout";
import { hud, scroll, StoryScene } from "./scene/StoryScene";
import { CHAPTERS, type ChapterId } from "./timeline";
import "./story.css";

/**
 * The scroll story (F3 + F12 + why-now): the 3D world stays pinned while the
 * chapters scroll over it; the scroll position drives time, track building and
 * the camera (see timeline.ts).
 */
export function Story() {
  const [data, setData] = useState<StoryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadStory().then(setData, (e: unknown) => setError(String(e)));
  }, []);
  useEffect(() => {
    const onScroll = () => void (scroll.target = window.scrollY / window.innerHeight);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const net = useMemo(
    () =>
      data &&
      buildNetwork({
        curves: data.curves,
        ourMonth: data.compare?.ourMonth ?? 0,
        closestTwin: data.compare?.closestTwin ?? null,
        growthPct: data.growthPct,
        whyNow: data.whyNow,
      }),
    [data],
  );

  if (error) return <div className="story-loading">Couldn't load the story: {error}</div>;
  if (!data || !net) return <div className="story-loading">Laying the tracks…</div>;

  return (
    <div className="story">
      <div className="story-stage">
        <Canvas camera={{ fov: 35, near: 0.1, far: 400 }} dpr={[1, 2]}>
          <StoryScene net={net} killers={data.killers} whyNow={data.whyNow} />
        </Canvas>
        <div className="story-hud">
          <span className="story-month" ref={(el) => void (hud.month = el)} />
          {data.sample && <span className="story-sample">Sample data: run the history step for real curves</span>}
        </div>
      </div>
      <div className="story-chapters">
        {CHAPTERS.map((c) => (
          <section key={c.id} className={`chapter chapter-${c.id}`} style={{ height: `${c.vh}vh` }}>
            {/* The card stays pinned while this track lasts, then leaves before the next one arrives. */}
            <div className="chapter-pin">
              <div className="chapter-card">{copy(c.id, data, net)}</div>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function copy(id: ChapterId, d: StoryData, net: Network) {
  const twins = net.lanes.filter((l) => l.kind === "twin");
  const dead = twins.filter((l) => l.endMonth !== null);
  const closest = d.compare?.closestTwin;
  const win = net.lanes.find((l) => l.kind === "future_win");
  const lose = net.lanes.find((l) => l.kind === "future_lose");
  const count = (v: string) => d.whyNow.filter((w) => w.verdict === v).length;
  switch (id) {
    case "hero":
      return (
        <>
          <p className="eyebrow">Sliding Doors</p>
          <h1>You built something. How do you sell it?</h1>
          <p>Scroll to see who tried before you, what stopped them, and which door is still open.</p>
        </>
      );
    case "idea":
      return (
        <>
          <h2>You're not the first.</h2>
          <p>
            {twins.length} startups had {d.name === "Sample startup" ? "this" : `${d.name}'s`} idea before. Same station, different doors.
          </p>
        </>
      );
    case "time":
      return (
        <>
          <h2>Watch what happened to them.</h2>
          <p>Each line is rebuilt from the twin's own website over the years (Keenable Time Machine). It bends with their momentum: hiring, team size, prices.</p>
          <p className="muted">
            {dead.length} of {twins.length} stopped.{" "}
            {d.killers
              .slice(0, 3)
              .map((k) => `${k.twin}: ${killerLabel(k.category).toLowerCase()}`)
              .join(" · ")}
          </p>
        </>
      );
    case "us":
      return (
        <>
          <h2>And here's you. Month {net.ourMonth}.</h2>
          <p>{closest ? `At your age, the twin most like you is ${closest}.` : "Your revenue is verified by CREEM, sale by sale."}</p>
          <p className="muted">
            The signals by your track: {count("gone")} cause{count("gone") === 1 ? "" : "s"} gone, {count("weaker")} weaker, {count("still_alive")} still around.
          </p>
        </>
      );
    case "doors":
      return (
        <>
          <h2>Two doors from here.</h2>
          <p>
            {lose?.label ?? "The losing curve"}, or {win?.label.replace(/^Like/, "like") ?? "the winning curve"}.
          </p>
          <p className="muted">{net.favoured === "win" ? "The evidence points to the open door." : net.favoured === "lose" ? "Right now the evidence points to the closed one. Here's what to change." : "The evidence is split: it's your call."}</p>
        </>
      );
  }
}
