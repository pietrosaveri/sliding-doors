import { poseAtY, Y_PER_MONTH, type Network } from "./layout";

/**
 * The scroll story. Each chapter is a block of the page, `vh` screens tall;
 * scrolling through it drives the 3D scene. Everything the scene shows at a
 * scroll position comes from `frameAt`, so scrolling back plays it in reverse.
 */
export const CHAPTERS = [
  { id: "hero", vh: 110, tab: "Your train" },
  { id: "idea", vh: 260, tab: "Twins" },
  { id: "time", vh: 510, tab: "Time machine" },
  { id: "us", vh: 200, tab: "You now" },
  { id: "doors", vh: 220, tab: "Two doors" },
] as const;

export type ChapterId = (typeof CHAPTERS)[number]["id"];

/** Where each chapter starts, in screens from the top of the page. */
export const CHAPTER_START: Record<ChapterId, number> = (() => {
  let at = 0;
  const out = {} as Record<ChapterId, number>;
  for (const c of CHAPTERS) {
    out[c.id] = at;
    at += c.vh / 100;
  }
  return out;
})();

export const STORY_SCREENS = CHAPTERS.reduce((s, c) => s + c.vh / 100, 0);

export interface Frame {
  chapter: ChapterId;
  /** 0–1 inside the chapter. */
  t: number;
  /** The twins' age on screen, in months since their launch. */
  month: number;
  /** Plan-y of our train. */
  ourY: number;
  /** Plan-y of every twin train (by lane id). */
  twinY: (laneId: string, endMonth: number | null) => number;
  /** Whether a twin's train is on screen yet (it appears when the sweep reaches its own track). */
  twinVisible: (laneId: string) => boolean;
  /** Track is shown up to this plan-y, per owner. */
  revealY: (owner: string) => number;
  /** How far the two futures are built, 0–1. */
  futures: number;
  /** Straight top view: centre of the screen in plan coordinates, and how many metres fit across. */
  camera: { x: number; y: number; width: number };
}

const LOOKAHEAD = 7;

/** `screens` = scroll position in viewport heights. */
export function frameAt(screens: number, net: Network, viewport = { width: 1460, height: 737 }): Frame {
  const chapter = [...CHAPTERS].reverse().find((c) => screens >= CHAPTER_START[c.id])?.id ?? "hero";
  const t = clamp01((screens - CHAPTER_START[chapter]) / (CHAPTERS.find((c) => c.id === chapter)!.vh / 100));
  const homeY = net.startY + 1;
  const ourAgeY = net.ourMonth * Y_PER_MONTH;
  const lastMonth = net.horizonMonth - 6;
  const at = (id: ChapterId) => (CHAPTER_START[id] <= screens ? (id === chapter ? t : 1) : 0);
  const idea = easeInOut(at("idea"));
  const time = easeInOut(at("time"));
  const us = easeInOut(at("us"));
  const doors = easeInOut(at("doors"));

  const month = time * lastMonth;
  // Before launch the trains roll from the trunk to the month-0 line; then time runs.
  const preY = net.startY + (0 - net.startY) * idea;
  const ourY = time > 0 ? Math.min(month * Y_PER_MONTH, ourAgeY) : lerp(homeY, Math.min(0, ourAgeY), idea);
  // Each twin train appears where its own track starts (after its switch) as the sweep passes, rides
  // along with the sweep, and waits at the month-0 line; then time runs.
  const ownStart = (laneId: string) => (net.pieces.find((p) => p.owner === laneId)?.y1 ?? 0) + 3.5;
  const twinY = (laneId: string, endMonth: number | null) =>
    time > 0 ? Math.min(month, endMonth ?? Infinity) * Y_PER_MONTH : Math.min(0, Math.max(ownStart(laneId), preY + 4));
  const front = time > 0 ? month * Y_PER_MONTH : preY;

  // Camera: close on our train, pull back over the fan, follow the front through time, come back to us, look ahead.
  // Trains stay big: never wider than the lanes need.
  const aspect = viewport.width / Math.max(1, viewport.height);
  const heroWidth = Math.max(9.8, 4.6 * aspect);
  const hero = { x: 0, y: net.startY - 0.85 + 0.44 * heroWidth / aspect, width: heroWidth };
  let left = 0;
  let right = 0;
  for (const lane of net.lanes) {
    if (lane.kind !== "twin") continue;
    // Include both ends of a consist as it rounds the switches.
    const y = Math.min(twinY(lane.id, lane.endMonth), preY + 4 + month * Y_PER_MONTH);
    for (const location of [y, y - 3, y - 7]) {
      const x = poseAtY(lane.path, location).x;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  const gutter = Math.min(100, viewport.width * 0.12);
  const usable = Math.max(1, viewport.width - 2 * gutter);
  const width = Math.max(9.8, (right - left + 1.8) * viewport.width / usable);
  const wide = { x: (left + right) / 2, y: preY + 2, width };
  const follow = { ...wide, y: front - 1 };
  const back = { x: 0, y: ourAgeY + 1, width: 12 };
  const ahead = { x: 0, y: ourAgeY + 8, width: 17 };
  let camera = hero;
  if (chapter === "idea") camera = {
    ...wide,
    y: lerp(hero.y + (preY - net.startY), wide.y, idea),
    width: Math.max(wide.width, lerp(hero.width, wide.width, idea)),
  };
  if (chapter === "time") camera = mix({ ...wide, y: front + 2 }, follow, easeInOut(clamp01(time * 3)));
  if (chapter === "us") camera = mix(follow, back, us);
  if (chapter === "doors") camera = mix(back, ahead, doors);

  return {
    chapter,
    t,
    month,
    ourY,
    twinY,
    twinVisible: (laneId) => time > 0 || (idea > 0 && preY + 4 >= ownStart(laneId)),
    revealY: (owner) => {
      if (owner === "trunk") return Math.max(preY + LOOKAHEAD, lerp(homeY + LOOKAHEAD, ourAgeY + LOOKAHEAD, idea));
      if (owner.startsWith("future:")) return doors > 0 ? ourAgeY + doors * 24 * Y_PER_MONTH + LOOKAHEAD : -Infinity;
      return front + LOOKAHEAD + (1 - idea) * 4;
    },
    futures: doors,
    camera,
  };
}

function mix(a: Frame["camera"], b: Frame["camera"], t: number): Frame["camera"] {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), width: lerp(a.width, b.width, t) };
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeInOut = (t: number) => t * t * (3 - 2 * t);
