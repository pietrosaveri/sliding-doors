import { Canvas } from "@react-three/fiber";
import { Suspense, useEffect, useState } from "react";
import type { StoryData } from "./data";
import type { Network } from "./layout";
import { useScene } from "../app/Conductor";
import { BubblePanelTarget, useBubbles, useClock } from "./scene/Bubble";
import { Trajectory } from "./Trajectory";
import { CompanyDetails, CompanyList } from "./CompanyDetails";
import { Bubbles } from "./scene/Bubbles";
import { scroll, StoryScene } from "./scene/StoryScene";
import { CHAPTERS, CHAPTER_START, type ChapterId } from "./timeline";
import "./story.css";

/**
 * The founder's train world: a fixed top view of the 3D scene, pinned, while
 * short chapter cards scroll over it. Scroll drives time (timeline.ts).
 */
export function StoryView({ data, net }: { data: StoryData; net: Network }) {
  useEffect(() => {
    const onScroll = () => void (scroll.target = window.scrollY / window.innerHeight);
    onScroll();
    scroll.current = scroll.target;
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const [detailSlot, setDetailSlot] = useState<HTMLDivElement | null>(null);
  const chapter = useClock((s) => s.chapter);
  const close = useBubbles((s) => s.close);
  const open = useBubbles((s) => s.open);
  const companies = data.dossier?.research.twins ?? [];
  const selected = companies.find((t) => open === `company:${t.name}` ||
    (!data.sample && (open === `twin:${t.name}` || open === `stop:${t.name}`)));
  useEffect(() => { detailSlot?.parentElement?.scrollTo(0, 0); }, [open, detailSlot]);
  useEffect(() => close, [close]);
  useSceneCommands(data);

  return (
    <div className="story">
      <div className="story-stage">
        <Canvas orthographic camera={{ position: [0, 80, 0], near: 0.1, far: 400, zoom: 50 }} dpr={[1, 2]} onPointerMissed={(e) => !(e.target as Element | null)?.closest?.(".bubble") && close()}>
          <Suspense fallback={null}>
            <StoryScene net={net} data={data} />
          </Suspense>
        </Canvas>
        <BubblePanelTarget.Provider value={selected ? null : detailSlot}>
          <Bubbles data={data} net={net} />
        </BubblePanelTarget.Provider>
        <aside className="chapter-card" aria-label="Story information">
          <div className="story-selection" ref={setDetailSlot}>
            {selected && data.dossier && <CompanyDetails key={selected.name} twin={selected} dossier={data.dossier} startupId={data.startupId} proximityBasis={data.sample ? undefined : net.lanes.find((l) => l.id === `twin:${selected.name}`)?.proximityBasis} />}
          </div>
          <div className="chapter-summary">{copy(chapter, data, net)}
            {data.dossier && <CompanyList companies={companies} startupId={data.startupId} sample={data.sample} />}
          </div>
        </aside>
        <MonthCounter ourMonth={net.ourMonth} />
        {data.sample && <span className="story-sample">{data.sampleReason}</span>}
      </div>
      <div className="story-chapters">
        {CHAPTERS.map((c) => (
          <section key={c.id} id={`chapter-${c.id}`} className="chapter" style={{ height: `${c.vh}vh` }} />
        ))}
      </div>
    </div>
  );
}

export function scrollToChapter(id: ChapterId) {
  window.scrollTo({ top: CHAPTER_START[id] * window.innerHeight + 2, behavior: "smooth" });
}

/** The Conductor moves the story: a twin, a signal, back to the start. */
function useSceneCommands(data: StoryData) {
  const n = useScene((s) => s.n);
  useEffect(() => {
    const c = useScene.getState().command;
    if (!c || n === 0) return;
    const open = (id: string) => setTimeout(() => useBubbles.setState({ open: id }), 900);
    if (c.type === "focus_twin") {
      scrollToChapter("time");
      open(`twin:${c.twin}`);
    } else if (c.type === "highlight_signal") {
      scrollToChapter("us");
      if (data.whyNow[c.index]) open(`signal:${c.index}`);
    } else if (c.type === "play_history" || c.type === "follow_train" || c.type === "set_year") {
      scrollToChapter("time");
    } else if (c.type === "reset_camera") {
      scrollToChapter("hero");
    }
  }, [n, data]);
}

function MonthCounter({ ourMonth }: { ourMonth: number }) {
  const chapter = useClock((s) => s.chapter);
  const month = useClock((s) => s.month);
  if (chapter === "hero" || chapter === "idea") return null;
  // Once the twins' history has run, the counter is back on our train.
  const ours = chapter === "us" || chapter === "doors";
  return (
    <div className="story-month">
      <small>{ours ? "You, month" : "Month"}</small>
      {ours ? ourMonth : month}
    </div>
  );
}

function copy(id: ChapterId, d: StoryData, net: Network) {
  const twins = net.lanes.filter((l) => l.kind === "twin");
  const dead = twins.filter((l) => l.endMonth !== null);
  const count = (v: string) => d.whyNow.filter((w) => w.verdict === v).length;
  switch (id) {
    case "hero":
      return (
        <>
          <span className="badge badge-primary">Your train</span>
          <h2>{d.name}</h2>
          <p>Scroll to travel through everyone who tried your idea. Tap the bubbles for the facts and sources.</p>
        </>
      );
    case "idea":
      return (
        <>
          <span className="badge">Scout · twins</span>
          <h2>You're not the first.</h2>
          <p>{twins.length} startups appear on these tracks. Select one to see what happened.</p>
        </>
      );
    case "time":
      return (
        <>
          <span className="badge">Scout · Time Machine</span>
          <h2>Watch what happened.</h2>
          <p>
            Follow each startup through its recorded history. {dead.length} of the {twins.length} tracks reach a stop.
          </p>
        </>
      );
    case "us":
      return (
        <>
          <span className="badge">Scout · why now</span>
          <h2>Here's you, month {net.ourMonth}.</h2>
          <p>
            The signals by your track: {count("gone")} cause{count("gone") === 1 ? "" : "s"} gone, {count("weaker")} weaker, {count("still_alive")} still around.
          </p>
        </>
      );
    case "doors":
      return <Trajectory net={net} data={d} />;
  }
}
