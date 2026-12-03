import { Billboard } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import type { WhyNowVerdict } from "../api/types";
import { killerLabel, VERDICT_LABEL } from "../lib/labels";
import { stationX, TRACK_END, Z } from "../lib/layout";
import { palette } from "../lib/palette";
import { useStore } from "../state/store";
import { Label } from "./Label";
import { Mat } from "./Mat";
import { useHover } from "./useHoverCursor";

/** x positions for n signals, between the milestone stations ahead of the depot. */
export function signalXs(n: number): number[] {
  const from = stationX(1) + 3.5;
  const to = TRACK_END - 4;
  const gap = n > 1 ? Math.min(7, (to - from) / (n - 1)) : 0;
  return Array.from({ length: n }, (_, i) => from + i * gap);
}

const LAMPS: { verdict: WhyNowVerdict["verdict"]; y: number }[] = [
  { verdict: "still_alive", y: 0.28 },
  { verdict: "weaker", y: 0 },
  { verdict: "gone", y: -0.28 },
];

/** Why-now signal posts along our track: green = the killer is gone, yellow = weaker, red = still alive. */
export function Signals({ verdicts }: { verdicts: WhyNowVerdict[] }) {
  const xs = signalXs(verdicts.length);
  return (
    <group>
      {verdicts.map((v, i) => (
        <Signal key={`${v.twin}-${v.category}-${i}`} verdict={v} index={i} x={xs[i]!} />
      ))}
    </group>
  );
}

function Signal({ verdict, index, x }: { verdict: WhyNowVerdict; index: number; x: number }) {
  const select = useStore((s) => s.select);
  const selected = useStore((s) => s.selection?.kind === "signal" && s.selection.index === index);
  const { bind, hovered } = useHover();
  const glow = useRef<THREE.Mesh>(null);
  const color = palette.signal[verdict.verdict];
  useFrame(({ clock }) => {
    if (!glow.current) return;
    const pulse = 1 + Math.sin(clock.elapsedTime * 2.4 + index) * 0.12;
    glow.current.scale.setScalar(pulse * (hovered || selected ? 1.35 : 1));
  });
  const lampY = LAMPS.find((l) => l.verdict === verdict.verdict)?.y ?? 0;
  return (
    <group position={[x, 0, Z.signal]} {...bind} onClick={(e) => (e.stopPropagation(), select({ kind: "signal", index }))}>
      <mesh position={[0, 0.08, 0]} castShadow>
        <boxGeometry args={[0.4, 0.16, 0.4]} />
        <Mat color="#5b6470" />
      </mesh>
      <mesh position={[0, 1.1, 0]} castShadow>
        <cylinderGeometry args={[0.06, 0.07, 2.1, 6]} />
        <Mat color="#4a525c" />
      </mesh>
      <group position={[0, 2.2, 0]}>
        <mesh castShadow>
          <boxGeometry args={[0.34, 0.92, 0.3]} />
          <Mat color="#2b3440" />
        </mesh>
        {LAMPS.map((l) => {
          const on = l.verdict === verdict.verdict;
          return (
            <mesh key={l.verdict} position={[0.0, l.y, 0.16]}>
              <sphereGeometry args={[0.1, 8, 6]} />
              <meshStandardMaterial color={on ? palette.signal[l.verdict] : "#46505b"} emissive={on ? palette.signal[l.verdict] : "#000"} emissiveIntensity={on ? 1.6 : 0} flatShading />
            </mesh>
          );
        })}
        {verdict.verdict === "unclear" && (
          <mesh position={[0, 0, 0.16]}>
            <sphereGeometry args={[0.1, 8, 6]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1} />
          </mesh>
        )}
        <Billboard position={[0, lampY, 0.25]}>
          <mesh ref={glow}>
            <circleGeometry args={[0.32, 20]} />
            <meshBasicMaterial color={color} transparent opacity={0.35} depthWrite={false} />
          </mesh>
        </Billboard>
      </group>
      <Label position={[0, 2.95, 0]} className={`lbl-signal sig-${verdict.verdict}`} onClick={() => select({ kind: "signal", index })}>
        <span className="lbl-dot" style={{ background: color }} />
        {killerLabel(verdict.category)}
        <em>{VERDICT_LABEL[verdict.verdict]}</em>
      </Label>
    </group>
  );
}
