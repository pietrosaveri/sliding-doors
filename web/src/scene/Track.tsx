import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { palette } from "../lib/palette";

export interface TrackProps {
  points: THREE.Vector3[];
  /** Ghost tracks are pale and translucent. */
  ghost?: boolean;
  opacity?: number;
  ballast?: boolean;
  gauge?: number;
  railColor?: string;
}

export function makeCurve(points: THREE.Vector3[]): THREE.Curve<THREE.Vector3> {
  if (points.length === 2) return new THREE.LineCurve3(points[0]!, points[1]!);
  return new THREE.CatmullRomCurve3(points, false, "centripetal");
}

const SLEEPER_GAP = 0.55;
const RAIL_Y = 0.2;

/** Rails with sleepers (instanced) and an optional ballast bed, following any curve. */
export function Track({ points, ghost = false, opacity = 1, ballast = true, gauge = 0.78, railColor }: TrackProps) {
  const curve = useMemo(() => makeCurve(points), [points]);
  const length = useMemo(() => curve.getLength(), [curve]);
  const count = Math.max(1, Math.floor(length / SLEEPER_GAP));
  const sleepers = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = sleepers.current;
    if (!mesh) return;
    const o = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      o.position.set(p.x, 0.1, p.z);
      o.rotation.set(0, Math.atan2(-tan.z, tan.x), 0);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [curve, count]);

  const rails = useMemo(() => {
    const samples = Math.max(2, Math.ceil(length / 0.4) + 1);
    return [-1, 1].map((side) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < samples; i++) {
        const t = i / (samples - 1);
        const p = curve.getPointAt(t);
        const tan = curve.getTangentAt(t);
        pts.push(new THREE.Vector3(p.x + -tan.z * side * (gauge / 2), RAIL_Y, p.z + tan.x * side * (gauge / 2)));
      }
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), samples * 2, 0.055, 4, false);
    });
  }, [curve, length, gauge]);

  const bed = useMemo(() => (ballast ? ballastGeometry(curve, length) : null), [curve, length, ballast]);

  const translucent = ghost || opacity < 1;
  const alpha = ghost ? 0.35 * opacity : opacity;
  const common = { flatShading: true, roughness: 0.9, transparent: translucent, opacity: alpha, depthWrite: !translucent } as const;

  return (
    <group>
      {bed && (
        <mesh geometry={bed} receiveShadow>
          <meshStandardMaterial color={ghost ? palette.ghost : palette.ballast} {...common} />
        </mesh>
      )}
      <instancedMesh ref={sleepers} args={[undefined, undefined, count]} castShadow={!translucent} receiveShadow>
        <boxGeometry args={[0.3, 0.08, 1.3]} />
        <meshStandardMaterial color={ghost ? palette.ghost : palette.sleeper} {...common} />
      </instancedMesh>
      {rails.map((g, i) => (
        <mesh key={i} geometry={g} castShadow={!translucent}>
          <meshStandardMaterial color={railColor ?? (ghost ? "#ffffff" : palette.rail)} metalness={ghost ? 0 : 0.35} {...common} roughness={0.5} />
        </mesh>
      ))}
    </group>
  );
}

/** A low ballast ribbon with sloped shoulders. */
function ballastGeometry(curve: THREE.Curve<THREE.Vector3>, length: number): THREE.BufferGeometry {
  const samples = Math.max(2, Math.ceil(length / 0.8) + 1);
  const profile: [number, number][] = [
    [-1.25, 0.005],
    [-0.9, 0.06],
    [0.9, 0.06],
    [1.25, 0.005],
  ];
  const positions: number[] = [];
  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    for (const [off, y] of profile) positions.push(p.x - tan.z * off, y, p.z + tan.x * off);
  }
  const index: number[] = [];
  const w = profile.length;
  for (let i = 0; i < samples - 1; i++) {
    for (let j = 0; j < w - 1; j++) {
      const a = i * w + j;
      const b = a + 1;
      const c = a + w;
      const d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
