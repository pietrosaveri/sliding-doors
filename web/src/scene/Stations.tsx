import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import type { LaunchedTier } from "../api/types";
import { euros } from "../lib/format";
import { MILESTONES, stationX, Z } from "../lib/layout";
import { palette } from "../lib/palette";
import { useStore } from "../state/store";
import { Label } from "./Label";
import { Mat } from "./Mat";
import { useHover } from "./useHoverCursor";

/** Milestone stations behind the main line; one per MRR level. */
export function MilestoneStations({ mrr }: { mrr: number }) {
  return (
    <group>
      {MILESTONES.map((m, i) => (
        <MilestoneStation key={m.label} index={i} passed={i === 0 || mrr >= m.mrr} />
      ))}
    </group>
  );
}

function MilestoneStation({ index, passed }: { index: number; passed: boolean }) {
  const m = MILESTONES[index]!;
  const x = stationX(index);
  const select = useStore((s) => s.select);
  const { bind } = useHover();
  const lamp = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ clock }) => {
    if (lamp.current) lamp.current.emissiveIntensity = passed ? 0.9 + Math.sin(clock.elapsedTime * 2 + index) * 0.25 : 0.05;
  });
  const roof = index === 0 ? "#b5654a" : "#e9e2cf";
  return (
    <group position={[x, 0, Z.platform]} {...bind} onClick={(e) => (e.stopPropagation(), select({ kind: "milestone", index }))}>
      {/* platform */}
      <mesh position={[0, 0.16, 0]} castShadow receiveShadow>
        <boxGeometry args={[3.8, 0.32, 1.3]} />
        <Mat color={palette.path} />
      </mesh>
      <mesh position={[0, 0.33, 0.6]}>
        <boxGeometry args={[3.8, 0.02, 0.1]} />
        <Mat color="#f1c95a" />
      </mesh>
      {/* shelter */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 1.1, 0.95, -0.3]} castShadow>
          <boxGeometry args={[0.1, 1.2, 0.1]} />
          <Mat color={palette.trainDark} />
        </mesh>
      ))}
      <mesh position={[0, 1.6, -0.2]} rotation={[0.18, 0, 0]} castShadow>
        <boxGeometry args={[2.7, 0.1, 1.0]} />
        <Mat color={roof} />
      </mesh>
      <mesh position={[0, 0.62, -0.45]} castShadow>
        <boxGeometry args={[1.5, 0.1, 0.3]} />
        <Mat color={palette.sleeper} />
      </mesh>
      {/* lantern */}
      <mesh position={[1.65, 0.9, 0.35]} castShadow>
        <cylinderGeometry args={[0.04, 0.05, 1.2, 5]} />
        <Mat color={palette.trainDark} />
      </mesh>
      <mesh position={[1.65, 1.55, 0.35]}>
        <octahedronGeometry args={[0.15, 0]} />
        <meshStandardMaterial ref={lamp} color={passed ? "#c9f7d8" : "#cfd5db"} emissive={passed ? "#4cd07d" : "#000"} flatShading />
      </mesh>
      <Label position={[0, 2.25, -0.2]} className={`lbl-station ${passed ? "is-passed" : ""}`}>
        <span className="lbl-dot" />
        {m.label}
      </Label>
    </group>
  );
}

/** The ticket office at the first station: one booth per launched CREEM tier. */
export function TicketOffice({ tiers }: { tiers: LaunchedTier[] }) {
  const select = useStore((s) => s.select);
  const { bind, hovered } = useHover();
  const x = stationX(0) - 6.5;
  const z = Z.platform - 1.6;
  const boothColors = ["#f2b544", "#e07a9b", "#6aa8e0"];
  return (
    <group position={[x, 0, z]} {...bind} onClick={(e) => (e.stopPropagation(), select({ kind: "office" }))}>
      <mesh position={[0, 0.75, 0]} castShadow receiveShadow scale={hovered ? 1.03 : 1}>
        <boxGeometry args={[2.6, 1.5, 1.6]} />
        <Mat color="#f4ead2" />
      </mesh>
      <mesh position={[0, 1.75, 0]} rotation={[0, Math.PI / 4, 0]} scale={[2.1, 0.6, 1.4]} castShadow>
        <coneGeometry args={[1.1, 1, 4]} />
        <Mat color="#c8614a" />
      </mesh>
      <mesh position={[0, 0.85, 0.81]}>
        <boxGeometry args={[1.0, 0.5, 0.04]} />
        <Mat color={palette.window} emissive="#ffd27a" emissiveIntensity={0.3} />
      </mesh>
      {tiers.map((t, i) => (
        <group key={t.productId} position={[1.9 + i * 0.95, 0, 0.3]}>
          <mesh position={[0, 0.5, 0]} castShadow>
            <boxGeometry args={[0.7, 1.0, 0.7]} />
            <Mat color={boothColors[i % boothColors.length]!} />
          </mesh>
          <mesh position={[0, 1.08, 0]} castShadow>
            <boxGeometry args={[0.85, 0.12, 0.85]} />
            <Mat color="#fbf6ea" />
          </mesh>
        </group>
      ))}
      <Label position={[0.6, 2.7, 0]} className="lbl-office" onClick={() => select({ kind: "office" })}>
        <strong>Ticket office</strong>
        {tiers.length > 0 ? (
          <span className="lbl-sub">{tiers.map((t) => `${t.name} ${euros(t.price)}`).join(" · ")}</span>
        ) : (
          <span className="lbl-sub">No CREEM store yet</span>
        )}
      </Label>
    </group>
  );
}

/** Buffer stops at both ends of a line. */
export function BufferStop({ x, z = 0, rotY = 0 }: { x: number; z?: number; rotY?: number }) {
  return (
    <group position={[x, 0, z]} rotation={[0, rotY, 0]}>
      <mesh position={[0, 0.4, 0]} castShadow>
        <boxGeometry args={[0.3, 0.5, 1.2]} />
        <Mat color="#d9534a" />
      </mesh>
      <mesh position={[0.02, 0.45, 0]}>
        <boxGeometry args={[0.32, 0.12, 1.22]} />
        <Mat color="#fbf6ea" />
      </mesh>
    </group>
  );
}
