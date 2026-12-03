import { useMemo } from "react";
import * as THREE from "three";
import type { Killer, Twin, TwinSnapshot } from "../api/types";
import { killerLabel, TWIN_STATUS, twinEnded } from "../lib/labels";
import { ghostZ, stationX, TRACK_END } from "../lib/layout";
import { CURRENT_YEAR, useStore } from "../state/store";
import { Label } from "./Label";
import { Mat } from "./Mat";
import { Track } from "./Track";
import { Train } from "./Train";

const X0 = stationX(0);
const X1 = TRACK_END - 3;

export function yearRange(twins: Twin[] | null): [number, number] {
  const starts = (twins ?? []).map((t) => t.startYear).filter((y): y is number => y !== null);
  const y0 = starts.length ? Math.min(...starts) : CURRENT_YEAR - 6;
  return [Math.min(y0, CURRENT_YEAR - 1), CURRENT_YEAR];
}

interface GhostProps {
  twins: Twin[];
  killers: Killer[] | null;
  history: Record<string, TwinSnapshot[]> | null;
}

/** Ghost twins on parallel tracks behind our line. The time slider moves them through their history. */
export function GhostLines({ twins, killers, history }: GhostProps) {
  const year = useStore((s) => s.year);
  const [y0, y1] = yearRange(twins);
  const toX = (y: number) => X0 + ((y - y0) / Math.max(1, y1 - y0)) * (X1 - X0);
  return (
    <group>
      {twins.map((t, i) => (
        <GhostLine key={t.name} twin={t} z={ghostZ(i)} toX={toX} year={year} y0={y0} killers={killers?.filter((k) => k.twin === t.name) ?? []} history={history?.[t.name] ?? null} />
      ))}
    </group>
  );
}

interface LineProps {
  twin: Twin;
  z: number;
  toX: (y: number) => number;
  year: number;
  y0: number;
  killers: Killer[];
  history: TwinSnapshot[] | null;
}

function GhostLine({ twin, z, toX, year, y0, killers, history }: LineProps) {
  const select = useStore((s) => s.select);
  const ended = twinEnded(twin);
  const start = twin.startYear ?? y0;
  const end = twin.endYear ?? CURRENT_YEAR;
  const xStart = toX(start) - 1.5;
  const xEnd = ended || twin.status === "acquired" ? toX(end) : TRACK_END - 1;
  const points = useMemo(() => [new THREE.Vector3(xStart, 0, z), new THREE.Vector3(xEnd, 0, z)], [xStart, xEnd, z]);
  // Fractional year: the slider moves continuously.
  const y = Math.min(year, ended || twin.status === "acquired" ? end : CURRENT_YEAR);
  const visible = year >= start - 0.5;
  const fade = Math.min(1, Math.max(0, year - (start - 0.5)) * 2);
  const trainX = Math.max(toX(start) + 1.2, toX(y));
  const crashed = ended && year >= end;
  const scrubbing = year < CURRENT_YEAR - 0.02;
  const snap = snapshotAt(history, year);
  const killer = killers[0];
  const onClick = () => select({ kind: "twin", name: twin.name });

  return (
    <group>
      <Track points={points} ghost ballast={false} />
      {ended && <BrokenEnd x={xEnd} z={z} />}
      {ended && (
        <group position={[xEnd + 2.2, 0, z + 1.1]}>
          <mesh position={[0, 0.65, 0]} rotation={[0, 0, 0.12]} castShadow>
            <cylinderGeometry args={[0.05, 0.06, 1.3, 5]} />
            <Mat color="#6b5a4a" />
          </mesh>
          <mesh position={[0.05, 1.2, 0]} rotation={[0, 0, 0.1]} castShadow>
            <boxGeometry args={[0.9, 0.45, 0.06]} />
            <Mat color="#e7d8c0" />
          </mesh>
          <Label position={[0, 1.55, 0]} className="lbl-killer" onClick={onClick}>
            <span className="x">✕</span>
            {killer ? killerLabel(killer.category) : twin.status === "pivoted" ? "Pivoted away" : "Cause unknown"}
            <em>{twin.endYear ?? ""}</em>
          </Label>
        </group>
      )}
      {!ended && twin.status === "acquired" && (
        <Label position={[xEnd + 1.2, 1.3, z]} className="lbl-acquired" onClick={onClick}>
          Acquired {twin.endYear ?? ""}
        </Label>
      )}
      {visible && (
        <Train
            x={trainX}
            z={z}
            wagons={1}
            ghost
            fade={fade * (crashed ? 0.7 : 1)}
            onClick={onClick}
            label={
              <Label position={[-1.6, 2.1, 0]} className={`lbl-ghost st-${twin.status}`} onClick={onClick}>
                <span className="lbl-row">
                  <strong>{twin.name}</strong>
                  <span className={`chip chip-${twin.status}`}>{TWIN_STATUS[twin.status]}</span>
                </span>
                {scrubbing && snap ? (
                  <span className="lbl-sub">
                    {snap.tagline ? `“${trim(snap.tagline, 38)}”` : ""}
                    {snap.priceTiers[0] ? ` · ${snap.priceTiers[0].price}` : ""}
                    {snap.teamSize ? ` · ${snap.teamSize} people` : ""}
                  </span>
                ) : null}
              </Label>
            }
          />
      )}
    </group>
  );
}

function BrokenEnd({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      {[
        { p: [0.7, 0.25, -0.38], r: [0, 0.3, 0.35] },
        { p: [0.9, 0.2, 0.42], r: [0, -0.5, -0.25] },
      ].map((d, i) => (
        <mesh key={i} position={d.p as [number, number, number]} rotation={d.r as [number, number, number]}>
          <boxGeometry args={[1.4, 0.08, 0.08]} />
          <meshStandardMaterial color="#ffffff" transparent opacity={0.5} depthWrite={false} />
        </mesh>
      ))}
      {[
        [1.6, 0.4, 0.6],
        [2.1, -0.3, -0.9],
        [1.3, 0.1, 1.2],
      ].map(([dx, dz, r], i) => (
        <mesh key={i} position={[dx!, 0.06, dz!]} rotation={[0, r!, 0.1]}>
          <boxGeometry args={[0.3, 0.08, 1.2]} />
          <meshStandardMaterial color="#dde8f7" transparent opacity={0.4} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

function snapshotAt(history: TwinSnapshot[] | null, year: number): TwinSnapshot | null {
  if (!history?.length) return null;
  const cutoff = `${Math.floor(year)}-12-31`;
  const past = history.filter((h) => h.asOf <= cutoff);
  return past[past.length - 1] ?? null;
}

const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Shown in the ghost area until Scout has found the twins. */
export function GhostEmptyState() {
  const lines = useMemo(() => [0, 1, 2].map((i) => [new THREE.Vector3(X0 - 2, 0, ghostZ(i)), new THREE.Vector3(X1, 0, ghostZ(i))]), []);
  return (
    <group>
      {lines.map((pts, i) => (
        <Track key={i} points={pts} ghost opacity={0.45} ballast={false} />
      ))}
      <Label position={[(X0 + X1) / 2, 1.2, ghostZ(1)]} className="lbl-empty">
        <strong>Scout hasn't run yet</strong>
        <span>Historical twins will appear here as ghost trains</span>
      </Label>
    </group>
  );
}
