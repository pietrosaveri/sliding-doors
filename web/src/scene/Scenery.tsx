import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { rng } from "../lib/easing";
import { palette } from "../lib/palette";
import { insideIsland } from "./Island";

export type KeepOut = (x: number, z: number) => boolean;

interface TreeSpec {
  x: number;
  z: number;
  s: number;
  kind: "pine" | "round";
  color: string;
  phase: number;
}

function placeTrees(keepOut: KeepOut, seed = 42): TreeSpec[] {
  const r = rng(seed);
  const out: TreeSpec[] = [];
  for (let i = 0; i < 2600 && out.length < 340; i++) {
    const x = -46 + r() * 82;
    const z = -26 + r() * 42;
    if (!insideIsland(x, z, 1.6) || keepOut(x, z)) continue;
    if (out.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 1.3)) continue;
    const autumn = r() < 0.22;
    const round = !autumn && r() < 0.14;
    const colors = autumn ? palette.autumn : palette.pines;
    out.push({
      x,
      z,
      s: 0.75 + r() * 0.65,
      kind: round ? "round" : "pine",
      color: round ? "#9ccf5a" : colors[Math.floor(r() * colors.length)]!,
      phase: r() * Math.PI * 2,
    });
  }
  return out;
}

const CONES = [
  { y: 0.85, r: 0.75, h: 1.3 },
  { y: 1.55, r: 0.58, h: 1.1 },
  { y: 2.15, r: 0.4, h: 0.9 },
];

/** Instanced low-poly forest with a gentle breeze. */
export function Trees({ keepOut, seed }: { keepOut: KeepOut; seed?: number }) {
  const trees = useMemo(() => placeTrees(keepOut, seed), [keepOut, seed]);
  const pines = useMemo(() => trees.filter((t) => t.kind === "pine"), [trees]);
  const rounds = useMemo(() => trees.filter((t) => t.kind === "round"), [trees]);
  const trunks = useRef<THREE.InstancedMesh>(null);
  const cones = useRef<THREE.InstancedMesh>(null);
  const canopies = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    trees.forEach((t, i) => {
      const tall = t.kind === "round" ? 1.5 : 1;
      o.position.set(t.x, 0.3 * t.s * tall, t.z);
      o.rotation.set(0, 0, 0);
      o.scale.set(t.s, t.s * tall, t.s);
      o.updateMatrix();
      trunks.current?.setMatrixAt(i, o.matrix);
    });
    pines.forEach((t, i) => {
      CONES.forEach((_, j) => cones.current?.setColorAt(i * 3 + j, c.set(t.color).offsetHSL(0, 0, j * 0.03)));
    });
    rounds.forEach((t, i) => canopies.current?.setColorAt(i, c.set(t.color)));
    for (const m of [trunks.current, cones.current, canopies.current]) {
      if (!m) continue;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
    }
  }, [trees, pines, rounds]);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const cm = cones.current;
    if (cm) {
      pines.forEach((tr, i) => {
        const sway = Math.sin(t * 0.9 + tr.phase) * 0.035;
        CONES.forEach((cn, j) => {
          const y = cn.y * tr.s;
          dummy.position.set(tr.x + sway * y, y, tr.z + sway * y * 0.4);
          dummy.rotation.set(sway * 0.4, j * 0.5 + tr.phase, -sway);
          dummy.scale.set(cn.r * tr.s, cn.h * tr.s, cn.r * tr.s);
          dummy.updateMatrix();
          cm.setMatrixAt(i * 3 + j, dummy.matrix);
        });
      });
      cm.instanceMatrix.needsUpdate = true;
    }
    const rm = canopies.current;
    if (rm) {
      rounds.forEach((tr, i) => {
        const sway = Math.sin(t * 0.8 + tr.phase) * 0.04;
        const y = 1.45 * tr.s;
        dummy.position.set(tr.x + sway * y, y, tr.z);
        dummy.rotation.set(0, tr.phase, -sway);
        dummy.scale.setScalar(0.72 * tr.s);
        dummy.updateMatrix();
        rm.setMatrixAt(i, dummy.matrix);
      });
      rm.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group>
      <instancedMesh ref={trunks} args={[undefined, undefined, trees.length]} castShadow>
        <cylinderGeometry args={[0.09, 0.13, 0.6, 5]} />
        <meshStandardMaterial color={palette.trunk} flatShading />
      </instancedMesh>
      <instancedMesh ref={cones} args={[undefined, undefined, pines.length * 3]} castShadow receiveShadow frustumCulled={false}>
        <coneGeometry args={[1, 1, 7]} />
        <meshStandardMaterial flatShading roughness={0.95} />
      </instancedMesh>
      <instancedMesh ref={canopies} args={[undefined, undefined, Math.max(1, rounds.length)]} castShadow frustumCulled={false}>
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial flatShading roughness={0.95} />
      </instancedMesh>
    </group>
  );
}

/** Rocks and bushes scattered over the grass. */
export function Props({ keepOut }: { keepOut: KeepOut }) {
  const items = useMemo(() => {
    const r = rng(7);
    const out: { x: number; z: number; s: number; rock: boolean; rot: number }[] = [];
    for (let i = 0; i < 900 && out.length < 90; i++) {
      const x = -46 + r() * 82;
      const z = -26 + r() * 42;
      if (!insideIsland(x, z, 0.8) || keepOut(x, z)) continue;
      out.push({ x, z, s: 0.15 + r() * 0.3, rock: r() < 0.55, rot: r() * 6 });
    }
    return out;
  }, [keepOut]);
  const rocks = items.filter((i) => i.rock);
  const bushes = items.filter((i) => !i.rock);
  const rockRef = useRef<THREE.InstancedMesh>(null);
  const bushRef = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    const fill = (m: THREE.InstancedMesh | null, list: typeof items, squash: number) => {
      if (!m) return;
      list.forEach((it, i) => {
        o.position.set(it.x, it.s * 0.4, it.z);
        o.rotation.set(0, it.rot, 0);
        o.scale.set(it.s * 1.3, it.s * squash, it.s);
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
      });
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
    };
    fill(rockRef.current, rocks, 0.8);
    fill(bushRef.current, bushes, 1.1);
  }, [rocks, bushes]);
  return (
    <group>
      <instancedMesh ref={rockRef} args={[undefined, undefined, Math.max(1, rocks.length)]} castShadow receiveShadow>
        <dodecahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color="#c9c3b5" flatShading />
      </instancedMesh>
      <instancedMesh ref={bushRef} args={[undefined, undefined, Math.max(1, bushes.length)]} castShadow>
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color={palette.grassDark} flatShading />
      </instancedMesh>
    </group>
  );
}

/** Soft low-poly clouds drifting below the island's rim. */
export function Clouds() {
  const clouds = useMemo(() => {
    const r = rng(99);
    return Array.from({ length: 9 }, () => ({
      x: -70 + r() * 130,
      y: -7 - r() * 7,
      z: 18 + r() * 18,
      s: 1.4 + r() * 1.6,
      speed: 0.4 + r() * 0.5,
      puffs: Array.from({ length: 4 }, (_, j) => ({ dx: (j - 1.5) * 1.3 + r() * 0.4, dy: r() * 0.5, dz: (r() - 0.5) * 1.2, s: 0.8 + r() * 0.7 })),
    }));
  }, []);
  const refs = useRef<(THREE.Group | null)[]>([]);
  useFrame((_, dt) => {
    clouds.forEach((c, i) => {
      const g = refs.current[i];
      if (!g) return;
      g.position.x += c.speed * dt;
      if (g.position.x > 70) g.position.x = -75;
    });
  });
  return (
    <group>
      {clouds.map((c, i) => (
        <group key={i} ref={(g) => void (refs.current[i] = g)} position={[c.x, c.y, c.z]} scale={c.s}>
          {c.puffs.map((p, j) => (
            <mesh key={j} position={[p.dx, p.dy, p.dz]} scale={[p.s, p.s * 0.7, p.s]}>
              <icosahedronGeometry args={[1, 0]} />
              <meshStandardMaterial color="#f4f7f2" flatShading roughness={1} transparent opacity={0.92} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}
