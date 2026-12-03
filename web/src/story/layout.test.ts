import { describe, expect, it } from "vitest";
import sample from "../dev/sample-story.json";
import type { TwinCurve } from "./data";
import { CURVE_ANGLE, pieceEnd, S_ADVANCE, S_SHIFT, type Pose } from "./kit";
import { buildNetwork, momentum, poseAtY, Y_PER_MONTH } from "./layout";

const curves = sample.curves as unknown as TwinCurve[];
const close = (a: Pose, b: Pose) => {
  expect(a.x).toBeCloseTo(b.x, 4);
  expect(a.y).toBeCloseTo(b.y, 4);
  expect(a.heading).toBeCloseTo(b.heading, 6);
};

describe("track kit", () => {
  it("matches the Astra spec: curve end at (-0.4567, 2.2961), 22.5° left", () => {
    close(pieceEnd("track_curve_left", { x: 0, y: 0, heading: 0 }), { x: -0.4567, y: 2.2961, heading: CURVE_ANGLE });
    close(pieceEnd("track_curve_right", { x: 0, y: 0, heading: 0 }), { x: 0.4567, y: 2.2961, heading: -CURVE_ANGLE });
  });

  it("four left curves make a quarter turn; an S-bend shifts 0.913 over 4.592", () => {
    let p: Pose = { x: 0, y: 0, heading: 0 };
    for (let i = 0; i < 4; i++) p = pieceEnd("track_curve_left", p);
    close(p, { x: -6, y: 6, heading: Math.PI / 2 });
    const s = pieceEnd("track_curve_left", pieceEnd("track_curve_right", { x: 0, y: 0, heading: 0 }));
    close(s, { x: S_SHIFT, y: S_ADVANCE, heading: 0 });
    expect(S_SHIFT).toBeCloseTo(0.9134, 3);
  });
});

describe("network", () => {
  const net = buildNetwork({ curves, ourMonth: 2, closestTwin: "EpiNote", growthPct: null, whyNow: [] });

  it("pieces chain: every piece starts where another one ends (or at the trunk start / a switch branch)", () => {
    const ends = net.pieces.flatMap((p) => {
      const out = [pieceEnd(p.kind, p.pose)];
      if (p.kind === "track_switch_left" || p.kind === "track_switch_right") {
        const sideX = (p.kind === "track_switch_left" ? -1 : 1) * 0.4567;
        out.push({ x: p.pose.x + sideX, y: p.pose.y + 2.2961, heading: 0 });
      }
      return out;
    });
    const starts = net.pieces.slice(1).filter((p) => !ends.some((e) => Math.hypot(e.x - p.pose.x, e.y - p.pose.y) < 1e-3));
    expect(starts).toEqual([]);
  });

  it("survivors on the right, the rest on the left, and all lanes reach month 0 side by side", () => {
    for (const lane of net.lanes.filter((l) => l.kind === "twin")) {
      const at0 = poseAtY(lane.path, 0);
      expect(Math.sign(at0.x)).toBe(lane.side);
      expect(Math.abs(at0.heading)).toBeLessThan(1e-6);
    }
    const xs = net.lanes.filter((l) => l.kind === "twin").map((l) => poseAtY(l.path, 0).x).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThan(1.5);
  });

  it("dead twins end in a buffer stop at their end month; survivors run to the horizon", () => {
    for (const lane of net.lanes.filter((l) => l.kind === "twin")) {
      const ends = net.pieces.filter((p) => p.owner === lane.id && p.kind === "track_end");
      if (lane.endMonth !== null) {
        expect(ends).toHaveLength(1);
        expect(ends[0]!.y0).toBeGreaterThanOrEqual(lane.endMonth * Y_PER_MONTH - 0.01);
        expect(ends[0]!.y0).toBeLessThan(lane.endMonth * Y_PER_MONTH + 2.01);
      } else {
        expect(ends).toHaveLength(0);
        expect(lane.path.at(-1)!.y).toBeGreaterThanOrEqual(net.horizonMonth * Y_PER_MONTH - 0.01);
      }
    }
  });

  it("lanes never cross: at every y, the order left to right stays the same", () => {
    const twins = net.lanes.filter((l) => l.kind === "twin");
    const order = (y: number) => twins.map((l) => [l.id, poseAtY(l.path, y).x] as const).sort((a, b) => a[1] - b[1]).map((e) => e[0]);
    const reference = order(0);
    for (let y = 0; y < 30; y += 0.5) {
      const alive = twins.filter((l) => l.endMonth === null || y < l.endMonth * Y_PER_MONTH).map((l) => l.id);
      expect(order(y).filter((id) => alive.includes(id))).toEqual(reference.filter((id) => alive.includes(id)));
    }
  });

  it("track beds (0.9 m wide) never overlap, also before month 0 and next to our line", () => {
    const lines = net.lanes.filter((l) => l.kind === "twin" || l.kind === "ours");
    let min = Infinity;
    for (let y = net.startY; y < 12; y += 0.25) {
      // A twin shares the trunk until its switch, and peels off over the switch's shared bed: check it once its curve back ends.
      const separate = (id: string) => net.pieces.find((p) => p.owner === id)!.y1 <= y;
      const xs = lines
        .filter((l) => (l.kind === "ours" || separate(l.id)) && (l.endMonth === null || y < l.endMonth * Y_PER_MONTH))
        .map((l) => poseAtY(l.path, y).x)
        .sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) min = Math.min(min, xs[i]! - xs[i - 1]!);
    }
    expect(min).toBeGreaterThan(0.9);
  });

  it("our line splits into two futures at our age", () => {
    const lose = net.lanes.find((l) => l.kind === "future_lose")!;
    const win = net.lanes.find((l) => l.kind === "future_win")!;
    expect(lose.label).toBe("Like EpiNote");
    expect(poseAtY(lose.path, 2 * Y_PER_MONTH + 8).x).toBeLessThan(0);
    expect(poseAtY(win.path, 2 * Y_PER_MONTH + 8).x).toBeGreaterThan(0);
  });

  it("momentum goes negative in a twin's last year and positive while it hires and grows", () => {
    const epi = curves.find((c) => c.twin === "EpiNote")!;
    const neuro = curves.find((c) => c.twin === "NeuroDiary")!;
    expect(momentum(epi, 57)).toBeLessThan(-0.33);
    expect(momentum(neuro, 40)).toBeGreaterThan(0.33);
  });
});
