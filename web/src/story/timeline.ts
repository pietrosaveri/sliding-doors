import { Y_PER_MONTH, type Network } from "./layout";

/**
 * The scroll story. Each chapter is a block of the page, `vh` screens tall;
 * scrolling through it drives the 3D scene. Everything the scene shows at a
 * scroll position comes from `frameAt`, so scrolling back plays it in reverse.
 */
export const CHAPTERS = [
  { id: "hero", vh: 110 },
  { id: "idea", vh: 160 },
  { id: "time", vh: 420 },
  { id: "us", vh: 160 },
  { id: "doors", vh: 220 },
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
  /** Twin trains fade in during "idea". */
  twinsVisible: number;
  /** Track is shown up to this plan-y, per owner. */
  revealY: (owner: string) => number;
  /** How far the two futures are built, 0–1. */
  futures: number;
  camera: { x: number; y: number; distance: number; pitch: number };
}

const LOOKAHEAD = 7;
const HERO_DISTANCE = 11;

/** `screens` = scroll position in viewport heights. */
export function frameAt(screens: number, net: Network): Frame {
  const chapter = [...CHAPTERS].reverse().find((c) => screens >= CHAPTER_START[c.id])?.id ?? "hero";
  const t = clamp01((screens - CHAPTER_START[chapter]) / (CHAPTERS.find((c) => c.id === chapter)!.vh / 100));
  const homeY = net.startY + 1;
  const ourAgeY = net.ourMonth * Y_PER_MONTH;
  const lastMonth = net.horizonMonth - 6;
  const width = Math.max(8, ...net.lanes.filter((l) => l.kind === "twin").map((l) => Math.abs(l.path.at(-1)?.x ?? 0))) * 2 + 6;

  const at = (id: ChapterId) => (CHAPTER_START[id] <= screens ? (id === chapter ? t : 1) : 0);
  const idea = ease(at("idea"));
  const time = easeInOut(at("time"));
  const us = easeInOut(at("us"));
  const doors = easeInOut(at("doors"));

  const month = time * lastMonth;
  // Before launch the trains roll from the trunk to the month-0 line; then time runs.
  const preY = net.startY + (0 - net.startY) * idea;
  const ourY = time > 0 ? Math.min(month * Y_PER_MONTH, ourAgeY) : lerp(homeY, Math.min(0, ourAgeY), idea);
  // Twin trains appear on their own lanes a little before the launch line and roll up to month 0.
  const twinY = (_: string, endMonth: number | null) => (time > 0 ? Math.min(month, endMonth ?? Infinity) * Y_PER_MONTH : lerp(-6, 0, idea));
  const front = time > 0 ? month * Y_PER_MONTH : preY;

  // Camera: close on our train, pull back over the fan, follow the front through time, come back to us, look ahead.
  const hero = { x: 0.6, y: homeY + 1.2, distance: HERO_DISTANCE, pitch: 0.95 };
  const wide = { x: 0, y: preY + 4, distance: width * 1.25, pitch: 1.15 };
  const follow = { x: 0, y: front + 3, distance: width * 1.2, pitch: 1.2 };
  const back = { x: 0, y: ourAgeY + 2, distance: 14, pitch: 1.0 };
  const ahead = { x: 0, y: ourAgeY + 9, distance: 22, pitch: 1.15 };
  let camera = hero;
  if (chapter === "idea") camera = mix(hero, wide, idea);
  if (chapter === "time") camera = mix(wide, follow, clamp01(time * 6));
  if (chapter === "us") camera = mix(follow, back, us);
  if (chapter === "doors") camera = mix(back, ahead, doors);

  return {
    chapter,
    t,
    month,
    ourY,
    twinY,
    twinsVisible: clamp01((idea - 0.35) / 0.4),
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
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), distance: lerp(a.distance, b.distance, t), pitch: lerp(a.pitch, b.pitch, t) };
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
