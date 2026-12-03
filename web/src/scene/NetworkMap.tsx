import { useMemo } from "react";
import * as THREE from "three";
import type { FeedItem } from "../api/types";
import { euros } from "../lib/format";
import { STATUS_LABEL } from "../lib/labels";
import { MILESTONES, mrrToX, stationX, TRACK_END, wagonsFor } from "../lib/layout";
import { investorColor } from "../lib/palette";
import { useStore } from "../state/store";
import { Label } from "./Label";
import { Mat } from "./Mat";
import { BufferStop } from "./Stations";
import { Track } from "./Track";
import { Train } from "./Train";

const LINE_START = stationX(0) - 6;
const lineZ = (i: number, n: number) => (i - (n - 1) / 2) * 4.2 - 5;

const BODY_COLORS = [
  { body: "#4aa39a", stripe: "#ee6a3c", roof: "#f2ecdc" },
  { body: "#d9534a", stripe: "#f2ecdc", roof: "#f2ecdc" },
  { body: "#5b7fc7", stripe: "#f2b544", roof: "#eef1f6" },
  { body: "#e3a33b", stripe: "#3a4652", roof: "#f6efde" },
];

/** Investor view: every startup in the investor's feed as a train on its own line. */
export function NetworkMap() {
  const investorId = useStore((s) => s.investorId);
  const investors = useStore((s) => s.investors);
  const feed = useStore((s) => (s.investorId ? s.feeds[s.investorId] : undefined));
  const select = useStore((s) => s.select);
  const index = investors.findIndex((i) => i.id === investorId);
  const investor = investors[index];
  const items: FeedItem[] = feed ?? [];
  const color = investorColor(Math.max(0, index));
  const gateX = mrrToX(investor?.thesis.minMrr ?? 0);
  const n = Math.max(1, items.length);
  const zs = items.map((_, i) => lineZ(i, n));
  const zMin = Math.min(-9, ...zs) - 2.2;
  const zMax = Math.max(-1, ...zs) + 2.2;

  return (
    <group>
      {items.map((item, i) => (
        <NetworkLine key={item.profile.startupId} item={item} z={zs[i]!} colors={BODY_COLORS[i % BODY_COLORS.length]!} onSelect={() => select({ kind: "profile", startupId: item.profile.startupId })} />
      ))}
      {items.length === 0 && (
        <Label position={[0, 1.5, -5]} className="lbl-empty">
          <strong>No startup matches this thesis yet</strong>
          <span>Trains appear here when their verified revenue crosses the line</span>
        </Label>
      )}
      {/* MRR scale markers */}
      {MILESTONES.slice(1).map((m, i) => (
        <group key={m.label} position={[stationX(i + 1), 0, zMax + 0.6]}>
          <mesh position={[0, 0.3, 0]}>
            <boxGeometry args={[0.12, 0.6, 0.12]} />
            <Mat color="#e6dcc3" />
          </mesh>
          <Label position={[0, 1.0, 0]} className="lbl-scale">
            {m.label}
          </Label>
        </group>
      ))}
      {/* thesis gate across all lines */}
      {investor && (
        <group position={[gateX, 0, 0]}>
          {[zMin, zMax].map((z) => (
            <mesh key={z} position={[0, 1.6, z]} castShadow>
              <boxGeometry args={[0.3, 3.2, 0.3]} />
              <Mat color={color} />
            </mesh>
          ))}
          <mesh position={[0, 3.3, (zMin + zMax) / 2]} castShadow>
            <boxGeometry args={[0.35, 0.3, zMax - zMin + 0.6]} />
            <Mat color={color} emissive={color} emissiveIntensity={0.25} />
          </mesh>
          <mesh position={[0, 0.07, (zMin + zMax) / 2]}>
            <boxGeometry args={[0.16, 0.04, zMax - zMin]} />
            <Mat color={color} emissive={color} emissiveIntensity={0.5} />
          </mesh>
          <Label position={[0, 4.4, zMax]} className="lbl-gate">
            <span className="lbl-swatch" style={{ background: color }} />
            {investor.name} · thesis ≥ {euros(investor.thesis.minMrr ?? 0)} MRR
          </Label>
        </group>
      )}
    </group>
  );
}

function NetworkLine({ item, z, colors, onSelect }: { item: FeedItem; z: number; colors: (typeof BODY_COLORS)[number]; onSelect: () => void }) {
  const mrr = item.profile.traction?.mrr ?? 0;
  const matched = item.status === "matched";
  const points = useMemo(() => [new THREE.Vector3(LINE_START, 0, z), new THREE.Vector3(TRACK_END, 0, z)], [z]);
  return (
    <group>
      <Track points={points} />
      <BufferStop x={LINE_START + 0.3} z={z} />
      <BufferStop x={TRACK_END - 0.3} z={z} />
      <Train
        x={Math.max(LINE_START + 2.8, mrrToX(mrr))}
        z={z}
        wagons={wagonsFor(mrr)}
        frost={matched ? 0 : 1}
        colors={colors}
        onClick={onSelect}
        label={
          <Label position={[-1.3, 2.5, 0]} className={`lbl-train ${matched ? "is-matched" : "is-anon"}`} onClick={onSelect}>
            <span className="lbl-row">
              <span className="lock">{matched ? "●" : "◌"}</span>
              <strong>{matched && item.profile.name ? item.profile.name : item.profile.codename}</strong>
            </span>
            <span className="lbl-sub">
              {item.profile.sector} · {item.profile.country} · {euros(mrr)} MRR
            </span>
            <span className={`badge badge-${item.status}`}>{STATUS_LABEL[item.status]}</span>
          </Label>
        }
      />
    </group>
  );
}
