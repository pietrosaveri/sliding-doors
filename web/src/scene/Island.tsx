import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { rng } from "../lib/easing";
import { palette } from "../lib/palette";

/** Island footprint: a superellipse centred at (CX, CZ). */
export const ISLAND = { cx: -5, cz: -5, a: 40, b: 20, n: 5 };

export function insideIsland(x: number, z: number, margin = 0): boolean {
  const { cx, cz, a, b, n } = ISLAND;
  return Math.pow(Math.abs((x - cx) / (a - margin)), n) + Math.pow(Math.abs((z - cz) / (b - margin)), n) <= 1;
}

function outline(inset: number, jitter: number, seed: number, segments = 72): THREE.Shape {
  const r = rng(seed);
  const { cx, cz, a, b, n } = ISLAND;
  const shape = new THREE.Shape();
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const k = 1 + (r() - 0.5) * jitter;
    const x = cx + Math.sign(c) * Math.pow(Math.abs(c), 2 / n) * (a - inset) * k;
    const z = cz + Math.sign(s) * Math.pow(Math.abs(s), 2 / n) * (b - inset) * k;
    // Shape y = -world z (the extrusion is rotated to stand up).
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  }
  shape.closePath();
  return shape;
}

/** Deterministic per-position noise so shared vertices move together (keeps faces closed). */
function hashJitter(g: THREE.BufferGeometry, amount: number, keepTopY?: number): void {
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (keepTopY !== undefined && Math.abs(y - keepTopY) < 1e-3) continue;
    const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const f = h - Math.floor(h);
    const h2 = Math.sin(x * 93.989 + y * 67.345 + z * 12.345) * 24634.6345;
    const f2 = h2 - Math.floor(h2);
    pos.setXYZ(i, x + (f - 0.5) * amount, y + (f2 - 0.5) * amount * 0.6, z + (f2 - 0.5) * amount);
  }
  g.computeVertexNormals();
}

function layer(shape: THREE.Shape, depth: number, steps: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, steps, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}

export function Island() {
  const { grass, cliff, dirt, under } = useMemo(() => {
    const grass = layer(outline(0, 0.012, 3), 0.55, 1);
    const cliff = layer(outline(0.5, 0.03, 7), 2.6, 3);
    hashJitter(cliff, 0.55, 2.6);
    const dirt = layer(outline(1.6, 0.05, 11, 40), 1.6, 2);
    hashJitter(dirt, 0.8);
    const under = new THREE.ConeGeometry(1, 1, 11, 3);
    hashJitter(under, 0.12);
    return { grass, cliff, dirt, under };
  }, []);

  return (
    <group>
      <mesh geometry={grass} position={[0, -0.55, 0]} receiveShadow>
        <meshStandardMaterial color={palette.grass} flatShading roughness={1} />
      </mesh>
      <mesh geometry={cliff} position={[0, -3.15, 0]} receiveShadow castShadow>
        <meshStandardMaterial color={palette.cliff} flatShading roughness={1} />
      </mesh>
      <mesh geometry={dirt} position={[0, -4.7, 0]}>
        <meshStandardMaterial color={palette.cliffDark} flatShading roughness={1} />
      </mesh>
      <mesh geometry={under} position={[ISLAND.cx, -9.6, ISLAND.cz]} rotation={[Math.PI, 0, 0]} scale={[ISLAND.a * 0.92, 9.8, ISLAND.b * 0.92]}>
        <meshStandardMaterial color={palette.rock} flatShading roughness={1} />
      </mesh>
    </group>
  );
}

/** Small floating islets around the main island, bobbing gently. */
export function Islets() {
  const items = useMemo(
    () => [
      { p: [-52, -5, 10] as const, s: 3.2, ph: 0 },
      { p: [44, -7, -16] as const, s: 4, ph: 1.7 },
      { p: [30, -10, 22] as const, s: 2.4, ph: 3.1 },
      { p: [-30, -12, -34] as const, s: 2.8, ph: 4.2 },
    ],
    [],
  );
  const refs = useRef<(THREE.Group | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    items.forEach((it, i) => {
      const g = refs.current[i];
      if (g) g.position.y = it.p[1] + Math.sin(t * 0.5 + it.ph) * 0.35;
    });
  });
  return (
    <group>
      {items.map((it, i) => (
        <group key={i} ref={(g) => void (refs.current[i] = g)} position={[it.p[0], it.p[1], it.p[2]]} scale={it.s}>
          <mesh position={[0, -0.1, 0]} receiveShadow>
            <cylinderGeometry args={[1, 0.95, 0.25, 7]} />
            <meshStandardMaterial color={palette.grass} flatShading />
          </mesh>
          <mesh position={[0, -0.95, 0]} rotation={[Math.PI, 0, 0]}>
            <coneGeometry args={[0.95, 1.5, 7]} />
            <meshStandardMaterial color={palette.cliff} flatShading />
          </mesh>
          <mesh position={[0.2, 0.35, -0.1]} castShadow>
            <coneGeometry args={[0.32, 0.8, 6]} />
            <meshStandardMaterial color={i % 2 ? palette.autumn[0] : palette.pines[1]} flatShading />
          </mesh>
          <mesh position={[0.2, 0.7, -0.1]} castShadow>
            <coneGeometry args={[0.22, 0.6, 6]} />
            <meshStandardMaterial color={i % 2 ? palette.autumn[0] : palette.pines[1]} flatShading />
          </mesh>
        </group>
      ))}
    </group>
  );
}
