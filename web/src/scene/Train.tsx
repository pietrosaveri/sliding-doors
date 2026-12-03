import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { easeOutBack } from "../lib/easing";
import { palette } from "../lib/palette";
import { useHover } from "./useHoverCursor";

export const LOCO_LEN = 2.6;
export const WAGON_LEN = 2.05;
export const GAP = 0.22;

export interface TrainProps {
  /** Target x of the train's front; the train glides there with a spring. */
  x: number;
  z?: number;
  wagons: number;
  /** 1 = frosted windows (anonymous), 0 = clear. Animated. */
  frost?: number;
  ghost?: boolean;
  /** Opacity multiplier for ghost trains. */
  fade?: number;
  colors?: { body: string; stripe: string; roof: string };
  onClick?: () => void;
  /** Called every frame with the animated front x and speed. */
  onMove?: (x: number, speed: number) => void;
  label?: ReactNode;
}

interface Mats {
  body: THREE.Material;
  stripe: THREE.Material;
  roof: THREE.Material;
  dark: THREE.Material;
  window: THREE.MeshStandardMaterial;
  light: THREE.Material;
}

const FROST = new THREE.Color(palette.frost);
const GLASS = new THREE.Color(palette.window);
const WARM = new THREE.Color("#ffd27a");

function useMats(ghost: boolean, colors: NonNullable<TrainProps["colors"]>): Mats {
  return useMemo(() => {
    const flat = (color: string) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85 });
    if (ghost) {
      const g = new THREE.MeshStandardMaterial({ color: "#c6d8ff", transparent: true, opacity: 0.6, depthWrite: false, emissive: "#7f9fff", emissiveIntensity: 0.45, flatShading: true });
      const w = new THREE.MeshStandardMaterial({ color: "#ffffff", transparent: true, opacity: 0.55, depthWrite: false, emissive: "#ffffff", emissiveIntensity: 0.4 });
      return { body: g, stripe: g, roof: g, dark: g, window: w, light: w };
    }
    return {
      body: flat(colors.body),
      stripe: flat(colors.stripe),
      roof: flat(colors.roof),
      dark: flat(palette.trainDark),
      window: new THREE.MeshStandardMaterial({ color: palette.window, roughness: 0.25, metalness: 0.1 }),
      light: new THREE.MeshStandardMaterial({ color: "#fff3c4", emissive: "#ffe08a", emissiveIntensity: 1.2 }),
    };
  }, [ghost, colors.body, colors.stripe, colors.roof]);
}

const DEFAULT_COLORS = { body: palette.trainBody, stripe: palette.trainStripe, roof: palette.trainRoof };

export function Train({ x, z = 0, wagons, frost = 0, ghost = false, fade = 1, colors = DEFAULT_COLORS, onClick, onMove, label }: TrainProps) {
  const group = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const state = useRef({ x, v: 0, frost, wheel: 0 });
  const wheels = useRef<THREE.Mesh[]>([]);
  const mats = useMats(ghost, colors);
  const { bind } = useHover();

  // Pop-in time per wagon index, so newly coupled wagons spring into place.
  const appear = useRef<number[]>([]);
  const prevWagons = useRef(wagons);
  if (wagons > prevWagons.current) {
    for (let i = prevWagons.current; i < wagons; i++) appear.current[i] = performance.now();
  }
  prevWagons.current = wagons;
  const wagonRefs = useRef<(THREE.Group | null)[]>([]);

  useFrame((_, dt) => {
    const s = state.current;
    const step = Math.min(dt, 1 / 30);
    // Critically damped spring: smooth start, smooth stop.
    const k = 5;
    const c = 2 * Math.sqrt(k);
    s.v += (k * (x - s.x) - c * s.v) * step;
    s.x += s.v * step;
    if (Math.abs(x - s.x) < 0.001 && Math.abs(s.v) < 0.001) {
      s.x = x;
      s.v = 0;
    }
    s.frost += (frost - s.frost) * (1 - Math.exp(-3 * step));
    s.wheel += (s.v * step) / 0.2;
    const t = performance.now() / 1000;
    if (group.current) group.current.position.set(s.x, 0, z);
    if (body.current) {
      const moving = Math.min(1, Math.abs(s.v));
      body.current.position.y = Math.sin(t * 2.2 + z) * 0.012 + Math.sin(t * 31) * 0.012 * moving;
      body.current.rotation.x = Math.sin(t * 1.3 + z) * 0.006;
    }
    for (const w of wheels.current) if (w) w.rotation.y = -s.wheel;
    if (!ghost) {
      mats.window.color.copy(GLASS).lerp(FROST, s.frost);
      mats.window.emissive.copy(WARM).lerp(FROST, s.frost);
      mats.window.emissiveIntensity = 0.35 + s.frost * 0.15;
      mats.window.roughness = 0.25 + s.frost * 0.6;
    } else {
      for (const m of [mats.body, mats.window] as THREE.MeshStandardMaterial[]) m.opacity = (m === mats.body ? 0.6 : 0.7) * fade;
    }
    const now = performance.now();
    wagonRefs.current.forEach((g, i) => {
      if (!g) return;
      const at = appear.current[i];
      const k2 = at === undefined ? 1 : easeOutBack((now - at) / 700);
      g.scale.setScalar(Math.max(0.001, k2));
    });
    onMove?.(s.x, s.v);
  });

  const addWheel = (m: THREE.Mesh | null) => {
    if (m && !wheels.current.includes(m)) wheels.current.push(m);
  };

  const cast = !ghost;
  return (
    <group ref={group}>
      <group
        ref={body}
        {...(onClick
          ? {
              ...bind,
              onClick: (e: { stopPropagation: () => void }) => {
                e.stopPropagation();
                onClick();
              },
            }
          : {})}
      >
        <Carriage len={LOCO_LEN} offset={0} loco mats={mats} cast={cast} addWheel={addWheel} />
        {Array.from({ length: wagons }, (_, i) => {
          const front = -(LOCO_LEN + GAP + i * (WAGON_LEN + GAP));
          return (
            <group key={i} position={[front - WAGON_LEN / 2, 0, 0]} ref={(g) => void (wagonRefs.current[i] = g)}>
              <Carriage len={WAGON_LEN} offset={WAGON_LEN / 2} mats={mats} cast={cast} addWheel={addWheel} />
              <mesh position={[WAGON_LEN / 2 + GAP / 2, 0.42, 0]} material={mats.dark}>
                <boxGeometry args={[GAP + 0.1, 0.12, 0.25]} />
              </mesh>
            </group>
          );
        })}
      </group>
      {label}
    </group>
  );
}

interface CarriageProps {
  len: number;
  /** x of the carriage's front, relative to the parent group. */
  offset: number;
  loco?: boolean;
  mats: Mats;
  cast: boolean;
  addWheel: (m: THREE.Mesh | null) => void;
}

function Carriage({ len, offset, loco = false, mats, cast, addWheel }: CarriageProps) {
  const cx = offset - len / 2;
  const windows = loco ? 3 : 4;
  const span = loco ? len - 1.2 : len - 0.5;
  const winStart = loco ? cx - len / 2 + 0.35 : cx - span / 2;
  return (
    <group>
      {/* chassis */}
      <mesh position={[cx, 0.38, 0]} material={mats.dark} castShadow={cast}>
        <boxGeometry args={[len - 0.1, 0.2, 0.9]} />
      </mesh>
      {/* body */}
      <mesh position={[cx, 0.97, 0]} material={mats.body} castShadow={cast} receiveShadow>
        <boxGeometry args={[len, 0.98, 1.1]} />
      </mesh>
      {/* stripe */}
      <mesh position={[cx, 0.62, 0]} material={mats.stripe}>
        <boxGeometry args={[len + 0.02, 0.16, 1.13]} />
      </mesh>
      {/* roof */}
      <mesh position={[cx, 1.5, 0]} material={mats.roof} castShadow={cast}>
        <boxGeometry args={[len - 0.04, 0.09, 1.16]} />
      </mesh>
      <mesh position={[cx, 1.58, 0]} material={mats.roof} castShadow={cast}>
        <boxGeometry args={[len - 0.5, 0.08, 0.8]} />
      </mesh>
      {/* windows (frosted while anonymous) */}
      {Array.from({ length: windows }, (_, i) => (
        <mesh key={i} position={[winStart + (span / windows) * (i + 0.5), 1.1, 0]} material={mats.window}>
          <boxGeometry args={[(span / windows) * 0.62, 0.34, 1.14]} />
        </mesh>
      ))}
      {loco && (
        <>
          {/* windshield and front face */}
          <mesh position={[offset + 0.01, 1.12, 0]} material={mats.window}>
            <boxGeometry args={[0.04, 0.36, 0.82]} />
          </mesh>
          <mesh position={[offset + 0.03, 0.62, 0]} material={mats.dark}>
            <boxGeometry args={[0.06, 0.26, 0.7]} />
          </mesh>
          {[-0.36, 0.36].map((zz) => (
            <mesh key={zz} position={[offset + 0.05, 0.8, zz]} material={mats.light}>
              <boxGeometry args={[0.05, 0.1, 0.16]} />
            </mesh>
          ))}
          <mesh position={[cx - 0.3, 1.7, 0]} material={mats.dark} castShadow={cast}>
            <boxGeometry args={[0.7, 0.14, 0.45]} />
          </mesh>
        </>
      )}
      {/* wheels */}
      {[cx - len / 2 + 0.45, cx - len / 2 + 0.8, cx + len / 2 - 0.8, cx + len / 2 - 0.45].flatMap((wx) =>
        [-0.42, 0.42].map((wz) => (
          <mesh key={`${wx}-${wz}`} ref={addWheel} position={[wx, 0.26, wz]} rotation={[Math.PI / 2, 0, 0]} material={mats.dark}>
            <cylinderGeometry args={[0.17, 0.17, 0.1, 8]} />
          </mesh>
        )),
      )}
    </group>
  );
}
