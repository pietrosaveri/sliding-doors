import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import type { Evidence } from "../../api/types";
import type { ChapterId } from "../timeline";
import { registerBubble } from "./anchors";
import "./bubble.css";

/**
 * Small bubbles next to clickable things in the world. Collapsed: a pill with
 * a dot and a few words. Open: a short card with key facts and the sources.
 * One bubble open at a time; clicking the 3D object opens its bubble too.
 * Plain DOM in a layer over the canvas, moved to its 3D anchor every frame.
 */
export const useBubbles = create<{ open: string | null; toggle: (id: string) => void; close: () => void }>((set, get) => ({
  open: null,
  toggle: (id) => set({ open: get().open === id ? null : id }),
  close: () => set({ open: null }),
}));

/** The chapter and the whole month on screen, for React parts that change with them (bubbles, tabs). */
export const useClock = create<{ chapter: ChapterId; month: number }>(() => ({ chapter: "hero", month: 0 }));

export const BubblePanelTarget = createContext<HTMLDivElement | null>(null);

export type Tone = "ours" | "twin" | "dead" | "good" | "warn" | "bad" | "neutral";

export interface BubbleProps {
  /** Same id as the <Anchor> it sticks to. */
  id: string;
  label: string;
  tone: Tone;
  title: string;
  lines: (string | null | undefined | false)[];
  sources?: (Evidence | { url: string; quote?: string })[];
  note?: string;
  children?: ReactNode;
  /** Colour of the dot (e.g. a twin's roof colour). */
  dot?: string;
}

export function Bubble({ id, label, tone, title, lines, sources = [], note, dot, children }: BubbleProps) {
  const panel = useContext(BubblePanelTarget);
  const open = useBubbles((s) => s.open === id);
  const toggle = useBubbles((s) => s.toggle);
  const shown = sources.filter((s, i, all) => s.url && all.findIndex((x) => x.url === s.url) === i).slice(0, 3);
  return (
    <div className="bubble-pos" ref={(el) => registerBubble(id, el)} style={{ zIndex: open ? 30 : 10 }}>
      <div className={`bubble tone-${tone} ${open ? "open" : ""}`}>
        <button className="bubble-pill" onClick={() => toggle(id)} aria-expanded={open} aria-controls={open ? "story-selected-detail" : undefined}>
          <span className="bubble-dot" style={dot ? { background: dot } : undefined} />
          <span className="bubble-label">{label}</span>
          <span className="bubble-plus">{open ? "–" : "+"}</span>
        </button>
        {open && panel && createPortal(
          <div className="bubble-card" id="story-selected-detail">
            <div className="story-detail-head">
              <h2>{title}</h2>
              <button type="button" className="bubble-close" aria-label="Close details" onClick={() => toggle(id)}>×</button>
            </div>
            {lines.filter(Boolean).map((l, i) => (
              <p key={i}>{l}</p>
            ))}
            {shown.length > 0 && (
              <div className="bubble-sources">
                {shown.map((s) => (
                  <a key={s.url} href={s.url} target="_blank" rel="noreferrer" title={"quote" in s && s.quote ? `“${s.quote}”` : s.url}>
                    {host(s.url)}
                  </a>
                ))}
              </div>
            )}
            {children}
            {note && <span className="bubble-note">{note}</span>}
          </div>, panel
        )}
      </div>
    </div>
  );
}

export function host(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Keep bubble text short: cut at a word boundary. */
export function short(text: string | null | undefined, max = 120): string {
  if (!text) return "";
  if (text.length <= max) return text;
  return text.slice(0, text.lastIndexOf(" ", max)).replace(/[,;:.]$/, "") + "…";
}
