/**
 * The modular track kit: the same pieces, dimensions and sockets as the Astra
 * asset prompts (design/astra-prompts.md, Batch A). Layout happens on the
 * ground plane in "plan" coordinates: x to the right, y forward (Blender's +Y),
 * heading in radians, positive = turned left. `toThree` maps a plan point to
 * three.js (the glTF export turns Blender +Y into three's -Z).
 */

export const RADIUS = 6;
export const CURVE_ANGLE = Math.PI / 8; // 22.5°
export const STRAIGHT = 2;
export const SHORT = 1;
/** Length of a switch's straight route; also a straight piece, so switches on the trunk keep their rhythm. */
export const SYNC = RADIUS * Math.sin(Math.PI / 8); // 2.2961
/** Sideways shift of an S-bend (curve one way, then back), and how far forward it goes. */
export const S_SHIFT = 2 * RADIUS * (1 - Math.cos(CURVE_ANGLE)); // 0.913
export const S_ADVANCE = 2 * RADIUS * Math.sin(CURVE_ANGLE); // 4.592

export type PieceKind =
  | "track_straight"
  | "track_straight_short"
  | "track_straight_sync"
  | "track_curve_left"
  | "track_curve_right"
  | "track_switch_left"
  | "track_switch_right"
  | "track_end";

export interface Pose {
  x: number;
  y: number;
  heading: number;
}

export const ORIGIN: Pose = { x: 0, y: 0, heading: 0 };

/** A point `dx` to the right and `dy` forward of a pose, in plan coordinates. */
export function offset(p: Pose, dx: number, dy: number): { x: number; y: number } {
  const c = Math.cos(p.heading);
  const s = Math.sin(p.heading);
  return { x: p.x + dx * c - dy * s, y: p.y + dx * s + dy * c };
}

/** Where a piece's socket_out (and socket_branch for switches) lands when the piece starts at `p`. */
export function pieceEnd(kind: PieceKind, p: Pose): Pose {
  switch (kind) {
    case "track_straight":
      return { ...offset(p, 0, STRAIGHT), heading: p.heading };
    case "track_straight_short":
    case "track_end":
      return { ...offset(p, 0, SHORT), heading: p.heading };
    case "track_curve_left":
      return curveEnd(p, -1);
    case "track_curve_right":
      return curveEnd(p, 1);
    case "track_straight_sync":
    case "track_switch_left":
    case "track_switch_right":
      return { ...offset(p, 0, SYNC), heading: p.heading };
  }
}

export function branchEnd(kind: "track_switch_left" | "track_switch_right", p: Pose): Pose {
  return curveEnd(p, kind === "track_switch_left" ? -1 : 1);
}

/** side -1 = left, +1 = right. */
function curveEnd(p: Pose, side: -1 | 1): Pose {
  const dx = side * RADIUS * (1 - Math.cos(CURVE_ANGLE));
  const dy = RADIUS * Math.sin(CURVE_ANGLE);
  return { ...offset(p, dx, dy), heading: p.heading - side * CURVE_ANGLE };
}

/**
 * Points along a piece's centreline (start → end), for drawing placeholders
 * and for moving trains. `route` picks a switch's branch.
 */
export function centreline(kind: PieceKind, p: Pose, route: "main" | "branch" = "main", steps = 8): Pose[] {
  const curveSide = kind === "track_curve_left" || (route === "branch" && kind === "track_switch_left") ? -1 : kind === "track_curve_right" || (route === "branch" && kind === "track_switch_right") ? 1 : 0;
  if (curveSide === 0) {
    const end = pieceEnd(kind, p);
    return Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps;
      return { x: p.x + (end.x - p.x) * t, y: p.y + (end.y - p.y) * t, heading: p.heading };
    });
  }
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = (CURVE_ANGLE * i) / steps;
    return { ...offset(p, curveSide * RADIUS * (1 - Math.cos(a)), RADIUS * Math.sin(a)), heading: p.heading - curveSide * a };
  });
}

/** Plan coordinates → three.js world (y up). */
export function toThree(x: number, y: number, height = 0): [number, number, number] {
  return [x, height, -y];
}
