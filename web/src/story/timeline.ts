import { poseAtY, Y_PER_MONTH, type Network } from "./layout";

/**
 * The scroll story. Each chapter is a block of the page, `vh` screens tall;
 * scrolling through it drives the 3D scene. Everything the scene shows at a
 * scroll position comes from `frameAt`, so scrolling back plays it in reverse.
 */
export const CHAPTERS = [
  { id: "hero", vh: 110, tab: "Your train" },
  { id: "idea", vh: 160, tab: "Twins" },
  { id: "time", vh: 420, tab: "Time machine" },
  { id: "us", vh: 160, tab: "You now" },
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
export function frameAt(screens: number, net: Network): Frame {
  const chapter = [...CHAPTERS].reverse().find((c) => screens >= CHAPTER_START[c.id])?.id ?? "hero";
  const t = clamp01((screens - CHAPTER_START[chapter]) / (CHAPTERS.find((c) => c.id === chapter)!.vh / 100));
  const homeY = net.startY + 1;
  const ourAgeY = net.ourMonth * Y_PER_MONTH;
  const lastMonth = net.horizonMonth - 6;
  const width = Math.max(16, Math.max(0, ...net.lanes.filter((l) => l.kind === "twin").map((l) => Math.abs(poseAtY(l.path, 0).x))) * 2 + 5);

  const at = (id: ChapterId) => (CHAPTER_START[id] <= screens ? (id === chapter ? t : 1) : 0);
  const idea = ease(at("idea"));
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
  const hero = { x: 1, y: homeY - 0.5, width: 11 };
  const wide = { x: 0, y: preY + 3, width };
  const follow = { x: 0, y: front + 1, width };
  const back = { x: 0, y: ourAgeY + 1, width: 12 };
  const ahead = { x: 0, y: ourAgeY + 8, width: 17 };
  let camera = hero;
  // Leave the hero shot quickly, then ride along with the sweep (and the trains on it).
  if (chapter === "idea") camera = mix(hero, wide, Math.min(1, idea * 3));
  if (chapter === "time") camera = mix(wide, follow, clamp01(time * 6));
  // Rewind fast to our train (it may be far behind the twins' last month), then hold on it.
  if (chapter === "us") camera = mix(follow, back, clamp01(us * 3));
  if (chapter === "doors") camera = mix(back, ahead, doors);

  return {
    chapter,
    t,
    month,
    ourY,
    twinY,
    twinVisible: (laneId) => time > 0 || (idea > 0 && preY + 6 >= ownStart(laneId)),
    revealY: (owner) => {
      if (owner === "trunk") return lerp(homeY + 4, Math.max(0, ourAgeY) + 2.3, idea);
      if (owner.startsWith("future:")) return ourAgeY + doors * (24 * Y_PER_MONTH + 4);
      return time > 0 ? front + LOOKAHEAD : idea >= 0.25 ? preY + LOOKAHEAD : -Infinity;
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
const ease = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
