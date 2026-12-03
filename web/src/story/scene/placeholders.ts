import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { centreline, type PieceKind, type Pose } from "../kit";

/**
 * Stand-in geometry for the Astra assets (design/astra-prompts.md), built from
 * the same spec: same origins, same dimensions, same top-down read. Each piece
 * kind is built once, in its local frame, with vertex colours (one draw call).
 * When the .glb files land, the scene swaps these for the real models.
 */
export const COLORS = {
  gravel: "#B9B1A3",
  sleeper: "#8A5A3B",
  rail: "#9AA3AE",
  frame: "#3B4266",
  white: "#F7F9FB",
  red: "#D64545",
  cream: "#F3E6C8",
  ground: "#DDE7D2",
  snow: "#F4F6F2",
};

const RAIL_X = 0.25;

/** Local plan (x right, y forward, z up) → three (x, up, -y). */
function at(geo: THREE.BufferGeometry, x: number, y: number, z: number, heading: number): THREE.BufferGeometry {
  geo.rotateY(heading);
  geo.translate(x, z, -y);
  return geo;
}

function painted(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color);
  const colors = new Float32Array(g.attributes.position!.count * 3);
  for (let i = 0; i < colors.length; i += 3) colors.set([c.r, c.g, c.b], i);
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute("uv");
  return g;
}

/** A box `w` wide (across), `h` tall, `l` long (along heading), its base centre at (x, y, z0). */
function box(w: number, h: number, l: number, x: number, y: number, z0: number, heading: number, color: string) {
  return painted(at(new THREE.BoxGeometry(w, h, l), x, y, z0 + h / 2, heading), color);
}

/** Bed, sleepers and rails along a centreline. */
function trackAlong(points: Pose[]): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  let travelled = 0;
  let nextSleeper = 0.125;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, heading: (a.heading + b.heading) / 2 };
    parts.push(box(0.9, 0.03, len + 0.01, mid.x, mid.y, 0, mid.heading, COLORS.gravel));
    for (const side of [-1, 1]) {
      const c = Math.cos(mid.heading);
      const s = Math.sin(mid.heading);
      parts.push(box(0.05, 0.06, len + 0.005, mid.x + side * RAIL_X * c, mid.y + side * RAIL_X * s, 0.08, mid.heading, COLORS.rail));
    }
    while (nextSleeper <= travelled + len) {
      const f = (nextSleeper - travelled) / len;
      const p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, heading: a.heading + (b.heading - a.heading) * f };
      parts.push(box(0.8, 0.05, 0.12, p.x, p.y, 0.03, p.heading, COLORS.sleeper));
      nextSleeper += 0.25;
    }
    travelled += len;
  }
  return parts;
}

const cache = new Map<PieceKind, THREE.BufferGeometry>();
const ORIGIN: Pose = { x: 0, y: 0, heading: 0 };

export function pieceGeometry(kind: PieceKind): THREE.BufferGeometry {
  const hit = cache.get(kind);
  if (hit) return hit;
  const curved = kind.includes("curve") || kind.includes("switch");
  const parts = trackAlong(centreline(kind, ORIGIN, "main", curved ? 12 : 1));
  if (kind === "track_switch_left" || kind === "track_switch_right") {
    parts.push(...trackAlong(centreline(kind, ORIGIN, "branch", 12)));
    const side = kind === "track_switch_left" ? 1 : -1;
    parts.push(box(0.15, 0.12, 0.2, side * 0.55, 0.4, 0, 0, "#F6C453"));
  }
  if (kind === "track_end") {
    // Buffer stop: frame beam with two buffers, and a white sign with red bands tilted back.
    parts.push(box(0.7, 0.12, 0.12, 0, 0.85, 0.22, 0, COLORS.frame));
    for (const side of [-1, 1]) {
      parts.push(box(0.06, 0.22, 0.06, side * 0.3, 0.92, 0, 0, COLORS.frame));
      parts.push(painted(at(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 10).rotateX(Math.PI / 2), side * 0.22, 0.74, 0.28, 0), COLORS.cream));
    }
    const sign = painted(new THREE.BoxGeometry(0.8, 0.22, 0.03), COLORS.white);
    const bands = [-0.2, 0.2].map((x) => painted(new THREE.BoxGeometry(0.12, 0.221, 0.032).translate(x, 0, 0), COLORS.red));
    const board = mergeGeometries([sign, ...bands])!;
    board.rotateX(-Math.PI / 2 + 0.6); // tilted back, readable from above
    parts.push(at(board, 0, 0.88, 0.48, 0));
    // Hazard stripes on the last sleepers, visible from straight above.
    parts.push(box(0.8, 0.012, 0.12, 0, 0.625, 0.08, 0, COLORS.red), box(0.8, 0.012, 0.12, 0, 0.875, 0.08, 0, COLORS.white));
  }
  const geo = mergeGeometries(parts)!;
  geo.computeVertexNormals();
  cache.set(kind, geo);
  return geo;
}

/** A five-point star, flat on the ground plane, for the hero emblem. */
export function starGeometry(outer = 0.14, inner = 0.06, depth = 0.03): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  return geo;
}
