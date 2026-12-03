export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const GAP = 14;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Keep the label near its anchor, preferring a vertical offset over a lane change. */
export function placeLabel(anchor: LabelBox, occupied: LabelBox[], width: number, height: number): LabelBox | null {
  const halfW = anchor.width / 2;
  const halfH = anchor.height / 2;
  const xs = [clamp(anchor.x, halfW, width - halfW)];
  const ys = [clamp(anchor.y, halfH, height - halfH)];
  for (const box of occupied) {
    const dx = (box.width + anchor.width) / 2 + GAP;
    const dy = (box.height + anchor.height) / 2 + GAP;
    xs.push(box.x - dx, box.x + dx);
    ys.push(box.y - dy, box.y + dy);
  }
  let best: LabelBox | null = null;
  let bestCost = Infinity;
  for (const x of xs) for (const y of ys) {
    const cost = 4 * (x - anchor.x) ** 2 + (y - anchor.y) ** 2;
    if (cost >= bestCost || x < halfW || x > width - halfW || y < halfH || y > height - halfH) continue;
    if (occupied.some(b => Math.abs(b.x - x) < (anchor.width + b.width) / 2 + GAP &&
                           Math.abs(b.y - y) < (anchor.height + b.height) / 2 + GAP)) continue;
    best = { ...anchor, x, y };
    bestCost = cost;
  }
  return best;
}
