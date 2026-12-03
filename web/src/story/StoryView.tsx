import { Canvas } from "@react-three/fiber";
import { Suspense, useEffect } from "react";
import { killerLabel } from "../lib/labels";
import type { StoryData } from "./data";
import type { Network } from "./layout";
import { useScene } from "../app/Conductor";
import { useBubbles, useClock } from "./scene/Bubble";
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
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const close = useBubbles((s) => s.close);
  useSceneCommands(data);

  return (
    <div className="story">
      <div className="story-stage">
        <Canvas orthographic camera={{ position: [0, 80, 0], near: 0.1, far: 400, zoom: 50 }} dpr={[1, 2]} onPointerMissed={(e) => !(e.target as Element | null)?.closest?.(".bubble") && close()}>
          <Suspense fallback={null}>
            <StoryScene net={net} data={data} />
          </Suspense>
        </Canvas>
        <Bubbles data={data} net={net} />
        <ChapterChips />
        <MonthCounter ourMonth={net.ourMonth} />
        {data.sample && <span className="story-sample">{data.sampleReason}</span>}
      </div>
      <div className="story-chapters">
        {CHAPTERS.map((c) => (
          <section key={c.id} id={`chapter-${c.id}`} className="chapter" style={{ height: `${c.vh}vh` }}>
            <div className="chapter-pin">
              <div className="chapter-card">{copy(c.id, data, net)}</div>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export function scrollToChapter(id: ChapterId) {
  window.scrollTo({ top: CHAPTER_START[id] * window.innerHeight + 2, behavior: "smooth" });
}

/** The story's chapters, following the scroll (click to jump). */
function ChapterChips() {
  const chapter = useClock((s) => s.chapter);
  return (
    <nav className="story-chips" aria-label="Chapters">
      {CHAPTERS.map((c) => (
        <button key={c.id} className={chapter === c.id ? "on" : ""} onClick={() => scrollToChapter(c.id)}>
          {c.tab}
        </button>
      ))}
    </nav>
  );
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
          <p>{twins.length} startups had this idea. Same station, different doors.</p>
        </>
      );
    case "time":
      return (
        <>
          <span className="badge">Scout · Time Machine</span>
          <h2>Watch what happened.</h2>
          <p>
            Each line is rebuilt from the twin's own website over the years. {dead.length} of {twins.length} stopped
            {d.killers[0] ? `: ${killerLabel(d.killers[0].category).toLowerCase()} was the most common reason.` : "."}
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
      return (
        <>
          <span className="badge">Two doors</span>
          <h2>Where you go next.</h2>
          <p>{net.favoured === "win" ? "The evidence points to the open door." : net.favoured === "lose" ? "Today the evidence points to the closed one. The signals say what to change." : "The evidence is split: it's your call."}</p>
        </>
      );
  }
}
